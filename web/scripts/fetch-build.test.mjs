import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULTS,
  chooseArtifact,
  chooseRun,
  digestProblem,
  manifestProblem,
  notFileOrFolder,
  parseArgs,
  startedAs,
  unpackArchive,
  unsafePath,
} from "./fetch-build.mjs";

const REPO = "example/soma";
const COMMIT = "a".repeat(40);
const OTHER = "b".repeat(40);
const want = { ...DEFAULTS, repo: REPO, commit: COMMIT };

/** A run that passes every check. Each test changes the one field it is about. */
function run(over = {}) {
  return {
    id: 1,
    path: DEFAULTS.workflow,
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    event: "push",
    head_branch: "main",
    head_sha: COMMIT,
    status: "completed",
    conclusion: "success",
    ...over,
  };
}

describe("chooseRun", () => {
  it("takes a finished push build of the commit", () => {
    expect(chooseRun([run()], want)).toEqual({ run: run() });
  });

  it("waits when no run is for the commit", () => {
    expect(chooseRun([], want).wait).toContain(COMMIT);
    expect(chooseRun([run({ head_sha: OTHER })], want).wait).toContain(COMMIT);
  });

  it("waits while the only usable run is not finished", () => {
    expect(chooseRun([run({ status: "in_progress", conclusion: null })], want)).toEqual({ wait: "run 1 is still in_progress" });
    expect(chooseRun([run({ status: "queued", conclusion: null })], want).wait).toContain("queued");
  });

  it("takes a finished good run although a newer run of the same commit still runs", () => {
    const runs = [run({ id: 2, status: "in_progress", conclusion: null }), run({ id: 1 })];
    expect(chooseRun(runs, want).run.id).toBe(1);
  });

  it("takes the good run although another run of the same commit was cancelled", () => {
    const runs = [run({ id: 2, conclusion: "cancelled" }), run({ id: 1 })];
    expect(chooseRun(runs, want).run.id).toBe(1);
  });

  const refusals = [
    ["a run of another workflow file", { path: ".github/workflows/other.yml" }, "belongs to .github/workflows/other.yml"],
    ["a run in another repository", { repository: { full_name: "someone/soma" } }, "is in someone/soma"],
    ["a run built from a fork", { head_repository: { full_name: "someone/soma" } }, "was built from someone/soma"],
    ["a run started by a pull request", { event: "pull_request" }, "was started by pull_request, not by a push"],
    ["a run started by hand", { event: "workflow_dispatch" }, "was started by workflow_dispatch, not by a push"],
    ["a run for another branch", { head_branch: "feature" }, "is for the branch feature"],
    ["a run that failed", { conclusion: "failure" }, "ended in failure"],
    ["a run that was cancelled", { conclusion: "cancelled" }, "ended in cancelled"],
  ];
  for (const [name, over, reason] of refusals) {
    it(`refuses ${name}`, () => {
      const got = chooseRun([run(over)], want);
      expect(got.run).toBeUndefined();
      expect(got.wait).toBeUndefined();
      expect(got.refuse).toContain(reason);
    });
  }

  it("does not wait for a run that could never be used", () => {
    const got = chooseRun([run({ event: "pull_request", status: "in_progress", conclusion: null })], want);
    expect(got.wait).toBeUndefined();
    expect(got.refuse).toContain("pull_request");
  });

  it("names every run it refused", () => {
    const got = chooseRun([run({ id: 3, event: "pull_request" }), run({ id: 4, conclusion: "failure" })], want);
    expect(got.refuse).toBe("run 3 was started by pull_request, not by a push; run 4 ended in failure");
  });
});

describe("chooseArtifact", () => {
  const artifact = (over = {}) => ({
    id: 9,
    name: "web-build",
    expired: false,
    digest: `sha256:${"c".repeat(64)}`,
    workflow_run: { head_sha: COMMIT },
    ...over,
  });

  it("takes the build artifact of the commit", () => {
    expect(chooseArtifact([artifact({ name: "other" }), artifact()], want).artifact.id).toBe(9);
  });

  const refusals = [
    ["a run with no build artifact", [artifact({ name: "other" })], "no artifact named web-build"],
    ["an expired artifact", [artifact({ expired: true })], "has expired"],
    ["an artifact of another commit", [artifact({ workflow_run: { head_sha: OTHER } })], `is for ${OTHER}`],
    ["an artifact without a digest", [artifact({ digest: undefined })], "has no sha256 digest"],
    ["an artifact with a digest of another kind", [artifact({ digest: `sha1:${"c".repeat(40)}` })], "has no sha256 digest"],
  ];
  for (const [name, artifacts, reason] of refusals) {
    it(`refuses ${name}`, () => {
      const got = chooseArtifact(artifacts, want);
      expect(got.artifact).toBeUndefined();
      expect(got.refuse).toContain(reason);
    });
  }
});

describe("digestProblem", () => {
  // The sha256 of the three bytes "abc".
  const ABC = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

  it("accepts the bytes GitHub stored", () => {
    expect(digestProblem(Buffer.from("abc"), ABC)).toBeNull();
  });

  it("refuses bytes that differ by one character", () => {
    expect(digestProblem(Buffer.from("abd"), ABC)).toContain(`GitHub reports ${ABC}`);
  });
});

describe("unsafePath", () => {
  it("refuses a path that leaves the folder", () => {
    for (const p of ["/etc/passwd", "../x", ".next/../../x", "a/.."]) expect(unsafePath(p), p).toBe(true);
  });

  it("accepts names that only look like it", () => {
    for (const p of [".next/BUILD_ID", "public/sw.js", "a..b/c", "..hidden", "a/b../c", "./public/sw.js"]) expect(unsafePath(p), p).toBe(false);
  });
});

describe("notFileOrFolder", () => {
  const FILE = "-rw-r--r--  0 runner docker  21 Jan  1 00:00 .next/BUILD_ID";
  const FOLDER = "drwxr-xr-x  0 runner docker   0 Jan  1 00:00 .next/";

  it("accepts files and folders", () => {
    expect(notFileOrFolder([FILE, FOLDER])).toBeNull();
  });

  it("names a symbolic link, a hard link and a device", () => {
    const link = "lrwxr-xr-x  0 runner docker   0 Jan  1 00:00 public/x -> /etc";
    const hard = "hrw-r--r--  0 runner docker   0 Jan  1 00:00 public/y link to .next/BUILD_ID";
    const device = "crw-r--r--  0 root root 1,3 Jan  1 00:00 dev/null";
    for (const odd of [link, hard, device]) expect(notFileOrFolder([FILE, odd, FOLDER])).toBe(odd);
  });
});

describe("manifestProblem", () => {
  it("accepts a push build of the commit", () => {
    expect(manifestProblem({ commit: COMMIT, event: "push" }, want)).toBeNull();
  });

  it("refuses another commit, another event and an empty file", () => {
    expect(manifestProblem({ commit: OTHER, event: "push" }, want)).toContain(OTHER);
    expect(manifestProblem({ commit: COMMIT, event: "pull_request" }, want)).toContain("pull_request");
    expect(manifestProblem(null, want)).toContain("undefined");
  });
});

describe("parseArgs", () => {
  const good = ["--repo", REPO, "--commit", COMMIT, "--out", "/tmp/out"];

  it("reads the three options and keeps the defaults", () => {
    expect(parseArgs(good)).toEqual({ ...DEFAULTS, repo: REPO, commit: COMMIT, out: "/tmp/out" });
  });

  it("refuses a short commit, a repository without an owner and a missing folder", () => {
    expect(() => parseArgs(["--repo", REPO, "--commit", COMMIT.slice(0, 12), "--out", "/tmp/out"])).toThrow("usage");
    expect(() => parseArgs(["--repo", "soma", "--commit", COMMIT, "--out", "/tmp/out"])).toThrow("usage");
    expect(() => parseArgs(good.slice(0, 4))).toThrow("usage");
    expect(() => parseArgs([...good, "--branch"])).toThrow("usage");
    expect(() => parseArgs(["repo", REPO])).toThrow("usage");
  });
});

describe("unpackArchive", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fetch-build-test-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** An archive like the one the build workflow packs, made from `files` plus what `more` adds. */
  function archive(manifest, more = () => {}) {
    const src = join(dir, "src");
    mkdirSync(join(src, ".next"), { recursive: true });
    mkdirSync(join(src, "public"), { recursive: true });
    writeFileSync(join(src, ".next", "BUILD_ID"), "build-1");
    writeFileSync(join(src, "public", "sw.js"), "// worker");
    if (manifest !== undefined) writeFileSync(join(src, "web-build.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
    more(src);
    const path = join(dir, "web-build.tar.gz");
    execFileSync("tar", ["-czf", path, "-C", src, ...readdirSync(src)]);
    return path;
  }
  const out = () => join(dir, "out");
  const target = () => ({ ...want, out: out() });
  const nothingWritten = () => expect(existsSync(out())).toBe(false);

  it("unpacks a push build of the commit and returns what it was made from", () => {
    const manifest = { commit: COMMIT, event: "push", lockfile_sha256: "d".repeat(64), node: "v22.0.0", files: 2 };
    const got = unpackArchive(archive(manifest), target());
    expect(got.manifest).toEqual(manifest);
    expect(got.entries).toBeGreaterThanOrEqual(3);
    expect(readFileSync(join(out(), ".next", "BUILD_ID"), "utf8")).toBe("build-1");
    expect(readFileSync(join(out(), "public", "sw.js"), "utf8")).toBe("// worker");
  });

  it("refuses a build of another commit and writes nothing", () => {
    expect(() => unpackArchive(archive({ commit: OTHER, event: "push" }), target())).toThrow(`names the commit ${OTHER}`);
    nothingWritten();
  });

  it("refuses a build made for a pull request and writes nothing", () => {
    expect(() => unpackArchive(archive({ commit: COMMIT, event: "pull_request" }), target())).toThrow("event pull_request");
    nothingWritten();
  });

  it("refuses an archive that does not say what it was made from", () => {
    expect(() => unpackArchive(archive(undefined), target())).toThrow("has no web-build.json");
    nothingWritten();
  });

  it("refuses an archive whose description is not JSON", () => {
    expect(() => unpackArchive(archive("not json"), target())).toThrow("is not JSON");
    nothingWritten();
  });

  it("refuses an archive that holds a link and writes nothing", () => {
    const path = archive({ commit: COMMIT, event: "push" }, (src) => symlinkSync("/etc", join(src, "public", "escape")));
    expect(() => unpackArchive(path, target())).toThrow("not a file or a folder");
    nothingWritten();
  });

  it("refuses a folder that already holds something, and leaves it as it was", () => {
    mkdirSync(out());
    writeFileSync(join(out(), "old"), "older build");
    expect(() => unpackArchive(archive({ commit: COMMIT, event: "push" }), target())).toThrow("is not empty");
    expect(readdirSync(out())).toEqual(["old"]);
  });

  it("unpacks into a folder that exists and is empty", () => {
    mkdirSync(out());
    unpackArchive(archive({ commit: COMMIT, event: "push" }), target());
    expect(readdirSync(out()).sort()).toEqual([".next", "public", "web-build.json"]);
  });
});

describe("started as a command", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fetch-build-test-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // Node resolves links for a module's own address and leaves the typed path as it is.
  it("knows the program that was started, also when its folder was reached through a link", () => {
    mkdirSync(join(dir, "real"));
    writeFileSync(join(dir, "real", "tool.mjs"), "");
    writeFileSync(join(dir, "real", "other.mjs"), "");
    symlinkSync(join(dir, "real"), join(dir, "linked"));
    const url = pathToFileURL(realpathSync(join(dir, "real", "tool.mjs"))).href;
    expect(startedAs(url, join(dir, "real", "tool.mjs"))).toBe(true);
    expect(startedAs(url, join(dir, "linked", "tool.mjs"))).toBe(true);
    expect(startedAs(url, join(dir, "linked", "other.mjs"))).toBe(false);
    expect(startedAs(url, join(dir, "real", "absent.mjs"))).toBe(false);
    expect(startedAs(url, undefined)).toBe(false);
  });

  // One start of Node, with no limit a busy machine could pass.
  it(
    "runs when its folder is reached through a link: no options is exit 1 with the usage line",
    () => {
      symlinkSync(dirname(fileURLToPath(import.meta.url)), join(dir, "scripts"));
      const run = spawnSync(process.execPath, [join(dir, "scripts", "fetch-build.mjs")], { encoding: "utf8" });
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/^fetch-build: usage/);
    },
    120_000,
  );
});
