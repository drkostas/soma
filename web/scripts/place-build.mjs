#!/usr/bin/env node
// Put an unpacked build (scripts/fetch-build.mjs leaves one) in place of the build a server is
// serving, and put the replaced build back when the new one does not start.
//
//   node scripts/place-build.mjs place   --from <unpacked build> --web <app folder> --previous <folder> [--with <name>=<folder>]...
//   node scripts/place-build.mjs restore --web <app folder> --previous <folder>
//   node scripts/place-build.mjs finish  --previous <folder>
//
// place moves every file of the build to the same path in the app folder. The folder .next is
// replaced as a whole, so nothing of the older build stays in it. Each --with replaces one more
// folder of the app in the same step, for example node_modules=<a folder with a new install>.
// What was replaced is moved to the --previous folder and never deleted, with a note of every
// step in place-build.json there.
//
// restore puts back what place replaced and moves the build that was placed to
// <previous>/failed. finish removes the --previous folder, once the new build has answered, or
// after a restore. It first moves the folder into <previous>.removing, so the name is free for
// the next place whatever the removal does. An entry that cannot be removed is named with its
// error, and the next finish tries it again.
//
// Every move is a rename, so no file is ever half written, and all the folders must be on one
// volume. The --previous folder must be outside the app folder, because the app's own tools
// read what is inside it. When a step of place fails, the steps before it are put back.
//
// A build never brings the server's settings or packages. A file whose name starts with .env,
// and anything under node_modules or .git, is refused before a single file moves.
//
// It needs Node 18 or newer and no installed package. It prints one line of JSON. Exit codes:
// 0 done, 1 refused or failed.

import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { MANIFEST, startedAs, unsafePath } from "./fetch-build.mjs";

export const BUILD_FOLDER = ".next";
export const JOURNAL = "place-build.json";
/** What finish adds to the name of the previous folder for the folder it removes from. */
export const REMOVING = ".removing";
const USAGE =
  "usage: place --from <unpacked build> --web <app folder> --previous <folder> [--with <name>=<folder>]... | " +
  "restore --web <app folder> --previous <folder> | finish --previous <folder>";
const NEEDS = { place: ["from", "web", "previous"], restore: ["web", "previous"], finish: ["previous"] };

/** Whether anything is at the path. A link that points nowhere counts, because it holds the name. */
function present(p) {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function isFolder(p) {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** The path of a build's file inside a folder. Paths of a build use forward slashes. */
function at(folder, path) {
  return join(folder, ...path.split("/"));
}

function move(source, target) {
  mkdirSync(dirname(target), { recursive: true });
  renameSync(source, target);
}

/** Why a file of a build may not be placed in the app folder, or null. */
export function refusedPath(path) {
  const parts = path.split("/");
  if (parts[0] === "node_modules" || parts[0] === ".git") return `${path}, which is under ${parts[0]}`;
  if (parts[parts.length - 1].startsWith(".env")) return `${path}, which is a settings file`;
  return null;
}

/** Why a folder cannot be replaced with --with beside a build that brings these files, or null. */
export function withProblem(name, files) {
  if (!name || name === "." || name === ".." || /[/\\]/.test(name)) return `--with ${name}: the name must be one folder of the app`;
  if (name === BUILD_FOLDER) return `--with ${name}: the build brings that folder itself`;
  const clash = files.find((f) => f === name || f.startsWith(`${name}/`));
  return clash ? `--with ${name}: the build brings ${clash}` : null;
}

/** The options of the command line. It throws the usage line when one is missing or malformed. */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const needs = NEEDS[command];
  if (!needs) throw new Error(USAGE);
  const out = { command, withs: [] };
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].startsWith("--") ? rest[i].slice(2) : "";
    const value = rest[i + 1];
    if (!key || value === undefined) throw new Error(USAGE);
    if (key === "with" && command === "place") {
      const eq = value.indexOf("=");
      if (eq < 1 || eq === value.length - 1) throw new Error(`--with ${value}: write it as <name>=<folder>`);
      out.withs.push({ name: value.slice(0, eq), folder: value.slice(eq + 1) });
    } else if (needs.includes(key) && out[key] === undefined) {
      out[key] = value;
    } else {
      throw new Error(USAGE);
    }
  }
  if (needs.some((key) => !out[key])) throw new Error(USAGE);
  return out;
}

/**
 * What an unpacked build says it was made from, and its files outside .next. It throws when the
 * folder is not a complete build, holds anything that is not a file or a folder, or brings a
 * file a build may not place.
 */
export function listBuild(from) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(from, MANIFEST), "utf8"));
  } catch {
    throw new Error(`${from} has no readable ${MANIFEST}, so it is not an unpacked build`);
  }
  if (!present(join(from, BUILD_FOLDER, "BUILD_ID"))) throw new Error(`${from} has no ${BUILD_FOLDER}/BUILD_ID, so the build is not complete`);
  const files = [];
  const walk = (folder, inside) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(folder, entry.name), path);
      else if (!entry.isFile()) throw new Error(`the build holds something that is not a file or a folder: ${path}`);
      else if (path !== MANIFEST && !path.startsWith(`${BUILD_FOLDER}/`)) files.push(path);
    }
  };
  walk(from, "");
  const refused = files.map(refusedPath).find(Boolean);
  if (refused) throw new Error(`the build brings ${refused}`);
  return { manifest, files: files.sort() };
}

function readJournal(previous) {
  let journal;
  try {
    journal = JSON.parse(readFileSync(join(previous, JOURNAL), "utf8"));
  } catch {
    throw new Error(`${previous} has no readable ${JOURNAL}, so it is not a folder that place filled`);
  }
  const steps = Array.isArray(journal?.steps) ? journal.steps : null;
  if (journal?.placeBuild !== 1 || !steps || steps.some((s) => typeof s?.path !== "string" || unsafePath(s.path))) {
    throw new Error(`${join(previous, JOURNAL)} is not a note that place wrote`);
  }
  return journal;
}

function writeJournal(previous, journal) {
  writeFileSync(join(previous, JOURNAL), `${JSON.stringify(journal, null, 1)}\n`);
}

/**
 * Undo the steps, newest first, from what is on the disk now, so it is right after a place that
 * ended at any point. It returns the paths it put back or took away.
 */
function putBack(web, previous, steps) {
  const undone = [];
  for (const step of [...steps].reverse()) {
    const target = at(web, step.path);
    const saved = at(join(previous, "old"), step.path);
    const failed = at(join(previous, "failed"), step.path);
    if (step.hadPrevious) {
      // Still in its place when the step never began.
      if (!present(saved)) continue;
      if (present(target)) move(target, failed);
      move(saved, target);
    } else if (!present(step.source) && present(target)) {
      move(target, failed);
    } else {
      continue;
    }
    undone.push(step.path);
  }
  return undone;
}

/** Move the build in `from` into the app folder `web`, and what it replaces into `previous`. */
export function place({ from, web, previous, withs = [] }) {
  from = resolve(from);
  web = resolve(web);
  previous = resolve(previous);
  if (!isFolder(web)) throw new Error(`the app folder ${web} is not a folder`);
  const fromWeb = relative(web, previous);
  if (fromWeb === "" || (!isAbsolute(fromWeb) && fromWeb !== ".." && !fromWeb.startsWith(`..${sep}`))) {
    throw new Error(`--previous ${previous} is inside the app folder, where the app's own tools would read it`);
  }
  if (present(previous) && (!isFolder(previous) || readdirSync(previous).length > 0)) {
    throw new Error(`${previous} is not empty: an earlier build was placed and neither restored nor finished`);
  }
  const { manifest, files } = listBuild(from);
  const names = new Set();
  for (const w of withs) {
    const why = withProblem(w.name, files) ?? (names.has(w.name) ? `--with ${w.name} is given twice` : null);
    if (why) throw new Error(why);
    if (!isFolder(w.folder)) throw new Error(`--with ${w.name}: ${w.folder} is not a folder`);
    names.add(w.name);
  }
  const steps = [
    { kind: "folder", path: BUILD_FOLDER, source: join(from, BUILD_FOLDER) },
    ...withs.map((w) => ({ kind: "folder", path: w.name, source: resolve(w.folder) })),
    ...files.map((path) => ({ kind: "file", path, source: at(from, path) })),
  ].map((step) => ({ ...step, hadPrevious: present(at(web, step.path)) }));
  const journal = { placeBuild: 1, commit: manifest?.commit ?? null, web, state: "placing", steps };
  mkdirSync(previous, { recursive: true });
  writeJournal(previous, journal);
  try {
    for (const step of steps) {
      const target = at(web, step.path);
      if (step.hadPrevious) move(target, at(join(previous, "old"), step.path));
      move(step.source, target);
    }
  } catch (err) {
    try {
      putBack(web, previous, steps);
    } catch (again) {
      throw new Error(`${err.message}. Putting the earlier steps back failed too (${again.message}). Run restore`);
    }
    writeJournal(previous, { ...journal, state: "restored" });
    throw new Error(`${err.message}. Every step before it was put back`);
  }
  writeJournal(previous, { ...journal, state: "placed" });
  return { ok: true, commit: journal.commit, placed: steps.map((s) => s.path), replaced: steps.filter((s) => s.hadPrevious).map((s) => s.path) };
}

/** Put back what the last place replaced in `web`. A second call changes nothing. */
export function restore({ web, previous }) {
  web = resolve(web);
  previous = resolve(previous);
  const journal = readJournal(previous);
  if (journal.web !== web) throw new Error(`${previous} holds what was replaced in ${journal.web}, not in ${web}`);
  const restored = journal.state === "restored" ? [] : putBack(web, previous, journal.steps);
  writeJournal(previous, { ...journal, state: "restored" });
  return { ok: true, commit: journal.commit ?? null, restored };
}

/** Run one remove call. An entry that is gone already is fine, and any other error is noted. */
function tryRemove(call, name, path, stays) {
  try {
    call(path);
  } catch (err) {
    if (err.code !== "ENOENT") stays.push({ call: name, code: err.code ?? "unknown", path });
  }
}

/** One pass over a real folder: its files and links first, then the folder itself. */
function removeOnce(folder, stays) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (err) {
    if (err.code !== "ENOENT") stays.push({ call: "readdir", code: err.code ?? "unknown", path: folder });
    return;
  }
  for (const entry of entries) {
    const child = join(folder, entry.name);
    // A link to a folder is not a folder here, so it is removed and never followed.
    if (entry.isDirectory()) removeOnce(child, stays);
    else tryRemove(unlinkSync, "unlink", child, stays);
  }
  tryRemove(rmdirSync, "rmdir", folder, stays);
}

/**
 * Remove a folder and all it holds, entry by entry, and return what stays as { call, code, path },
 * the entry that could not be removed before the folders it keeps. Node's own recursive remove
 * reports only that the top folder is not empty and never the entry or its error. A busy machine
 * can refuse an entry for a moment, so what stays is tried again after a short wait.
 */
export function removeTree(top, { passes = 4, waitMs = 250 } = {}) {
  let stays = [];
  for (let pass = 1; pass <= passes; pass += 1) {
    stays = [];
    if (isFolder(top)) removeOnce(top, stays);
    else tryRemove(unlinkSync, "unlink", top, stays);
    if (stays.length === 0 || pass === passes) break;
    if (waitMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs * pass);
  }
  return stays;
}

/**
 * Remove the folder place filled. It refuses a folder place did not fill, and a place that stopped
 * half way. The folder goes under <previous>.removing first, and what an earlier finish left there
 * is removed too.
 */
export function finish({ previous, waitMs = 250 }) {
  previous = resolve(previous);
  const removing = `${previous}${REMOVING}`;
  if (present(previous)) {
    const journal = readJournal(previous);
    if (journal.state === "placing") throw new Error(`a place into ${journal.web} stopped half way. Run restore before finish`);
    mkdirSync(removing, { recursive: true });
    renameSync(previous, join(removing, `${Date.now()}-${process.pid}`));
  }
  if (!present(removing)) return { ok: true, removed: false };
  const stays = removeTree(removing, { waitMs });
  if (stays.length > 0) {
    // A folder is listed only because an entry below it stays, so the entries come first.
    const entries = stays.filter((s) => !(s.call === "rmdir" && s.code === "ENOTEMPTY"));
    const first = entries[0] ?? stays[0];
    throw new Error(
      `${previous} is free again, and ${entries.length || stays.length} of its entries could not be removed from ${removing}. ` +
        `The first is ${first.path} (${first.call} ${first.code}). The next finish tries them again`,
    );
  }
  return { ok: true, removed: true };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  console.log(JSON.stringify({ place, restore, finish }[options.command](options)));
}

if (startedAs(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`place-build: ${err.message}`);
    process.exit(1);
  }
}
