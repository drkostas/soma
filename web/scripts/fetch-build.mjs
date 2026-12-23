#!/usr/bin/env node
// Fetch the web build that GitHub made for one commit of main, check where it came from, and
// unpack it. For a server that hosts soma itself and serves a finished build instead of making
// one (the workflow .github/workflows/web-build.yml makes the builds).
//
//   GITHUB_TOKEN=... node scripts/fetch-build.mjs --repo <owner/name> --commit <full sha> --out <folder>
//
// It needs Node 18 or newer, tar and unzip, and no installed package, so it runs before the
// server has installed anything. The token only needs to read the repository's Actions.
//
// It takes a build only when all of this holds, and says which check failed when one does not:
//   - the run belongs to the build workflow file of that repository, and not to a fork
//   - the run was started by a push to main and ended in success
//   - the run's commit is the commit asked for
//   - the downloaded file has the digest GitHub reports for the artifact
//   - the archive holds only files and folders, all inside the folder it is unpacked into
//   - the file inside that says what the build was made from names the same commit and a push
//
// Nothing is written into the --out folder before every check has passed, and the folder must
// be empty or absent, so a refused build never mixes with an older one.
//
// It prints one line of JSON. Exit codes: 0 unpacked, 3 no finished build of that commit yet
// (wait, or build on the server), 1 a check failed or something could not be read.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULTS = { workflow: ".github/workflows/web-build.yml", branch: "main", artifact: "web-build" };
export const MANIFEST = "web-build.json";
const ARCHIVE = "web-build.tar.gz";
const USAGE = "usage: --repo <owner/name> --commit <full sha> --out <folder>";
const LISTING_BYTES = 64 * 1024 * 1024;

/** Why a run can never be the source of a build, or null when it can. */
function wrongSource(r, want) {
  if (r.path !== want.workflow) return `run ${r.id} belongs to ${r.path}`;
  if (r.repository?.full_name !== want.repo) return `run ${r.id} is in ${r.repository?.full_name}`;
  if (r.head_repository?.full_name !== want.repo) return `run ${r.id} was built from ${r.head_repository?.full_name}`;
  if (r.event !== "push") return `run ${r.id} was started by ${r.event}, not by a push`;
  if (r.head_branch !== want.branch) return `run ${r.id} is for the branch ${r.head_branch}`;
  return null;
}

/**
 * The run to take a build from ({ run }), a reason to come back later ({ wait }), or why no
 * run of that commit can be used ({ refuse }). A finished good run wins over one that still
 * runs, so a second run of the same commit does not hold a server back.
 */
export function chooseRun(runs, want) {
  const mine = runs.filter((r) => r.head_sha === want.commit);
  if (mine.length === 0) return { wait: `no run of ${want.workflow} for ${want.commit}` };
  const reasons = [];
  const usable = [];
  for (const r of mine) {
    const bad = wrongSource(r, want);
    if (bad) reasons.push(bad);
    else usable.push(r);
  }
  const good = usable.find((r) => r.status === "completed" && r.conclusion === "success");
  if (good) return { run: good };
  const running = usable.find((r) => r.status !== "completed");
  if (running) return { wait: `run ${running.id} is still ${running.status}` };
  for (const r of usable) reasons.push(`run ${r.id} ended in ${r.conclusion}`);
  return { refuse: reasons.join("; ") };
}

/** The artifact of that run to download ({ artifact }), or why there is none ({ refuse }). */
export function chooseArtifact(artifacts, want) {
  const a = artifacts.find((x) => x.name === want.artifact);
  if (!a) return { refuse: `the run has no artifact named ${want.artifact}` };
  if (a.expired) return { refuse: `the artifact ${a.id} has expired` };
  if (a.workflow_run?.head_sha !== want.commit) return { refuse: `the artifact ${a.id} is for ${a.workflow_run?.head_sha}` };
  if (!/^sha256:[0-9a-f]{64}$/.test(a.digest ?? "")) return { refuse: `the artifact ${a.id} has no sha256 digest` };
  return { artifact: a };
}

/** Why the downloaded bytes are not the artifact GitHub stored, or null when they are. */
export function digestProblem(bytes, expected) {
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  return digest === expected ? null : `the download has the digest ${digest}, GitHub reports ${expected}`;
}

/**
 * Whether the module at `url` is the program that was started. Node resolves links for a
 * module's own address and leaves the path on the command line as it was typed, so the two are
 * compared by their real paths. Compared as written, a script reached through a linked folder
 * ran nothing and ended with exit 0.
 */
export function startedAs(url, typed = process.argv[1]) {
  if (!typed) return false;
  try {
    return realpathSync(typed) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

/** A path inside the archive that would land outside the folder it is unpacked into. */
export function unsafePath(p) {
  return p.startsWith("/") || p.split("/").includes("..");
}

/**
 * The first line of a long listing (`tar -tv`) that is not a plain file or a folder. A link can
 * point outside the folder, and a build holds none.
 */
export function notFileOrFolder(lines) {
  return lines.find((line) => line[0] !== "-" && line[0] !== "d") ?? null;
}

/** Why the build is not the one asked for, from what it says it was made from, or null. */
export function manifestProblem(manifest, want) {
  if (manifest?.commit !== want.commit) return `the build names the commit ${manifest?.commit}`;
  if (manifest.event !== "push") return `the build was made for the event ${manifest.event}`;
  return null;
}

/** The options of the command line. It throws the usage line when one is missing or malformed. */
export function parseArgs(argv) {
  const out = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.startsWith("--") ? argv[i].slice(2) : "";
    if (!key || argv[i + 1] === undefined) throw new Error(USAGE);
    out[key] = argv[i + 1];
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(out.repo ?? "") || !/^[0-9a-f]{40}$/.test(out.commit ?? "") || !out.out) throw new Error(USAGE);
  return out;
}

function lines(output) {
  return output.toString().split("\n").filter(Boolean);
}

/**
 * Check the archive and unpack it into want.out. It returns what the build says it was made
 * from, with the number of entries. It throws before it writes anything when a check fails.
 */
export function unpackArchive(archivePath, want) {
  if (existsSync(want.out) && readdirSync(want.out).length > 0) throw new Error(`the folder ${want.out} is not empty`);
  const names = lines(execFileSync("tar", ["-tzf", archivePath], { maxBuffer: LISTING_BYTES }));
  const outside = names.find(unsafePath);
  if (outside) throw new Error(`the archive holds a path that leaves the folder: ${outside}`);
  const odd = notFileOrFolder(lines(execFileSync("tar", ["-tvzf", archivePath], { maxBuffer: LISTING_BYTES })));
  if (odd) throw new Error(`the archive holds something that is not a file or a folder: ${odd}`);
  if (!names.includes(MANIFEST)) throw new Error(`the archive has no ${MANIFEST}`);
  let manifest;
  try {
    manifest = JSON.parse(execFileSync("tar", ["-xzOf", archivePath, MANIFEST]).toString());
  } catch {
    throw new Error(`${MANIFEST} in the archive is not JSON`);
  }
  const wrong = manifestProblem(manifest, want);
  if (wrong) throw new Error(wrong);
  mkdirSync(want.out, { recursive: true });
  execFileSync("tar", ["-xzf", archivePath, "-C", want.out]);
  return { entries: names.length, manifest };
}

async function github(url, token, accept, seconds) {
  const res = await fetch(url, {
    headers: { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "soma-fetch-build", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(seconds * 1000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${new URL(url).pathname}`);
  return res;
}

async function main() {
  const want = parseArgs(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) throw new Error("GITHUB_TOKEN is not set, and GitHub gives an artifact only to a signed-in request");
  const api = `https://api.github.com/repos/${want.repo}/actions`;
  const json = async (path) => (await github(`${api}${path}`, token, "application/vnd.github+json", 60)).json();

  const file = want.workflow.split("/").pop();
  const { workflow_runs: runs } = await json(`/workflows/${file}/runs?head_sha=${want.commit}&per_page=100`);
  const picked = chooseRun(runs, want);
  if (picked.wait) {
    console.log(JSON.stringify({ ok: false, wait: picked.wait }));
    return 3;
  }
  if (picked.refuse) throw new Error(`no build to take: ${picked.refuse}`);

  const { artifacts } = await json(`/runs/${picked.run.id}/artifacts?per_page=100`);
  const chosen = chooseArtifact(artifacts, want);
  if (chosen.refuse) throw new Error(chosen.refuse);
  const artifact = chosen.artifact;

  // The download answers with a redirect to a storage host. fetch does not send the token there.
  const zip = Buffer.from(await (await github(`${api}/artifacts/${artifact.id}/zip`, token, "application/vnd.github+json", 600)).arrayBuffer());
  const changed = digestProblem(zip, artifact.digest);
  if (changed) throw new Error(changed);

  const work = mkdtempSync(join(tmpdir(), "soma-build-"));
  try {
    const zipPath = join(work, "build.zip");
    writeFileSync(zipPath, zip);
    execFileSync("unzip", ["-q", "-o", zipPath, ARCHIVE, "-d", work]);
    const { entries, manifest } = unpackArchive(join(work, ARCHIVE), want);
    console.log(JSON.stringify({ ok: true, run: picked.run.id, artifact: artifact.id, bytes: zip.length, digest: artifact.digest, entries, ...manifest }));
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (startedAs(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`fetch-build: ${err.message}`);
      process.exit(1);
    },
  );
}
