import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANIFEST } from "./fetch-build.mjs";
import { JOURNAL, REMOVING, finish, listBuild, parseArgs, place, refusedPath, removeTree, restore, withProblem } from "./place-build.mjs";

const COMMIT = "a".repeat(40);
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "place-build.mjs");

let root;
let from;
let web;
let previous;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "place-build-"));
  from = join(root, "fetched");
  web = join(root, "app");
  previous = join(root, "previous");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    const file = join(folder, ...path.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/** Every file under a folder with its text, so two states of a folder can be compared. */
function tree(folder) {
  const out = {};
  const walk = (dir, inside) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else out[path] = entry.isFile() ? readFileSync(join(dir, entry.name), "utf8") : "(not a file)";
    }
  };
  if (existsSync(folder)) walk(folder, "");
  return out;
}

const NEW_BUILD = {
  [MANIFEST]: JSON.stringify({ commit: COMMIT, event: "push" }),
  ".next/BUILD_ID": "new",
  ".next/server/page.js": "new page",
  "public/sw.js": "new worker",
  "next-env.d.ts": "new types",
};

/** An app folder that serves an older build. */
const OLD_APP = {
  "package.json": "{}",
  "public/logo.svg": "logo",
  "public/sw.js": "old worker",
  ".next/BUILD_ID": "old",
  ".next/only-in-old.js": "old only",
  "node_modules/pkg/index.js": "old package",
};

function newBuild(extra = {}) {
  write(from, { ...NEW_BUILD, ...extra });
}

describe("place", () => {
  it("puts a build into an app folder that has none, and keeps nothing because nothing was replaced", () => {
    newBuild();
    write(web, { "package.json": "{}" });
    const done = place({ from, web, previous });
    expect(done).toMatchObject({ ok: true, commit: COMMIT, replaced: [] });
    expect(done.placed).toEqual([".next", "next-env.d.ts", "public/sw.js"]);
    expect(tree(web)).toEqual({
      "package.json": "{}",
      ".next/BUILD_ID": "new",
      ".next/server/page.js": "new page",
      "public/sw.js": "new worker",
      "next-env.d.ts": "new types",
    });
    expect(Object.keys(tree(previous))).toEqual([JOURNAL]);
  });

  it("replaces the older build as a whole and moves what it replaced to the previous folder", () => {
    newBuild();
    write(web, OLD_APP);
    const done = place({ from, web, previous });
    expect(done.replaced).toEqual([".next", "public/sw.js"]);
    const now = tree(web);
    expect(now[".next/BUILD_ID"]).toBe("new");
    expect(now[".next/only-in-old.js"]).toBeUndefined();
    expect(now["public/sw.js"]).toBe("new worker");
    // What the build does not bring stays as it was.
    expect(now["public/logo.svg"]).toBe("logo");
    expect(now["node_modules/pkg/index.js"]).toBe("old package");
    const kept = tree(join(previous, "old"));
    expect(kept).toEqual({ ".next/BUILD_ID": "old", ".next/only-in-old.js": "old only", "public/sw.js": "old worker" });
  });

  it("replaces one more folder with --with in the same step", () => {
    newBuild();
    write(web, OLD_APP);
    const install = join(root, "install");
    write(install, { "pkg/index.js": "new package" });
    const done = place({ from, web, previous, withs: [{ name: "node_modules", folder: install }] });
    expect(done.replaced).toEqual([".next", "node_modules", "public/sw.js"]);
    expect(tree(web)["node_modules/pkg/index.js"]).toBe("new package");
    expect(tree(join(previous, "old"))["node_modules/pkg/index.js"]).toBe("old package");
    expect(existsSync(install)).toBe(false);
  });

  it("puts every earlier step back when a later step fails", () => {
    // The build brings public/sw.js, and here public is a file, so that step cannot make its folder.
    newBuild();
    write(web, { "package.json": "{}", ".next/BUILD_ID": "old", ".next/only-in-old.js": "old only", public: "a file where a folder is expected" });
    const before = tree(web);
    expect(before[".next/BUILD_ID"]).toBe("old");
    expect(() => place({ from, web, previous })).toThrow(/Every step before it was put back/);
    expect(tree(web)).toEqual(before);
    expect(JSON.parse(readFileSync(join(previous, JOURNAL), "utf8")).state).toBe("restored");
  });

  describe("refuses before it moves anything", () => {
    const cases = [
      ["a previous folder that is not empty", () => write(previous, { "left.txt": "x" }), /is not empty/],
      ["a previous folder inside the app folder", () => (previous = join(web, "kept")), /inside the app folder/],
      ["the app folder itself as the previous folder", () => (previous = web), /inside the app folder/],
      ["an app folder that does not exist", () => rmSync(web, { recursive: true }), /is not a folder/],
      ["a folder without the file that says what the build was made from", () => rmSync(join(from, MANIFEST)), /not an unpacked build/],
      ["a build without its build id", () => rmSync(join(from, ".next", "BUILD_ID")), /not complete/],
      ["a link inside the build folder", () => symlinkSync("/etc/hosts", join(from, ".next", "link")), /not a file or a folder: \.next\/link/],
      ["a link beside the build folder", () => symlinkSync("/etc/hosts", join(from, "public", "link")), /not a file or a folder: public\/link/],
      ["a settings file", () => write(from, { ".env.local": "SECRET=1" }), /\.env\.local, which is a settings file/],
      ["a settings file in a folder", () => write(from, { "config/.env": "SECRET=1" }), /config\/\.env, which is a settings file/],
      ["a package", () => write(from, { "node_modules/pkg/index.js": "x" }), /under node_modules/],
    ];
    it.each(cases)("%s", (_name, arrange, message) => {
      newBuild();
      write(web, OLD_APP);
      arrange();
      const before = { web: tree(web), from: tree(from) };
      expect(() => place({ from, web, previous })).toThrow(message);
      expect(tree(web)).toEqual(before.web);
      expect(tree(from)).toEqual(before.from);
    });

    it.each([
      ["a name with a folder in it", "public/assets", /must be one folder/],
      ["the folder above", "..", /must be one folder/],
      ["the build folder", ".next", /brings that folder itself/],
      ["a folder the build brings a file into", "public", /the build brings public\/sw\.js/],
    ])("--with %s", (_name, name, message) => {
      newBuild();
      write(web, OLD_APP);
      const folder = join(root, "other");
      mkdirSync(folder);
      const before = tree(web);
      expect(() => place({ from, web, previous, withs: [{ name, folder }] })).toThrow(message);
      expect(tree(web)).toEqual(before);
    });

    it("--with a folder that does not exist, or the same name twice", () => {
      newBuild();
      write(web, OLD_APP);
      const folder = join(root, "install");
      expect(() => place({ from, web, previous, withs: [{ name: "node_modules", folder }] })).toThrow(/is not a folder/);
      mkdirSync(folder);
      const twice = [{ name: "node_modules", folder }, { name: "node_modules", folder }];
      expect(() => place({ from, web, previous, withs: twice })).toThrow(/given twice/);
      expect(tree(web)).toEqual(OLD_APP);
    });
  });
});

describe("restore", () => {
  it("brings the app folder back to what it was, and moves the placed build aside", () => {
    newBuild();
    write(web, OLD_APP);
    const install = join(root, "install");
    write(install, { "pkg/index.js": "new package" });
    place({ from, web, previous, withs: [{ name: "node_modules", folder: install }] });
    const back = restore({ web, previous });
    expect(back.restored.sort()).toEqual([".next", "next-env.d.ts", "node_modules", "public/sw.js"]);
    expect(tree(web)).toEqual(OLD_APP);
    expect(tree(join(previous, "failed"))).toEqual({
      ".next/BUILD_ID": "new",
      ".next/server/page.js": "new page",
      "node_modules/pkg/index.js": "new package",
      "public/sw.js": "new worker",
      "next-env.d.ts": "new types",
    });
  });

  it("takes away a build that replaced nothing", () => {
    newBuild();
    write(web, { "package.json": "{}" });
    place({ from, web, previous });
    restore({ web, previous });
    expect(tree(web)).toEqual({ "package.json": "{}" });
  });

  it("changes nothing the second time, also when a later build stands in the app folder by then", () => {
    newBuild();
    write(web, { "package.json": "{}" });
    place({ from, web, previous });
    restore({ web, previous });
    write(web, { "public/sw.js": "a worker from somewhere else", ".next/BUILD_ID": "later" });
    const after = tree(web);
    expect(restore({ web, previous }).restored).toEqual([]);
    expect(tree(web)).toEqual(after);
  });

  it("is right after a place that stopped between its two moves of one step", () => {
    newBuild();
    write(web, OLD_APP);
    place({ from, web, previous });
    // As if place had ended after it moved the older .next away and before it moved the new one in.
    renameSync(join(web, ".next"), join(from, ".next"));
    restore({ web, previous });
    expect(tree(web)).toEqual(OLD_APP);
    expect(tree(join(previous, "failed"))[".next/BUILD_ID"]).toBeUndefined();
  });

  it("leaves alone a step that never began", () => {
    newBuild();
    write(web, OLD_APP);
    place({ from, web, previous });
    // As if place had ended before the step for public/sw.js: the older file in its place, the new one not moved.
    renameSync(join(web, "public", "sw.js"), join(from, "public", "sw.js"));
    renameSync(join(previous, "old", "public", "sw.js"), join(web, "public", "sw.js"));
    restore({ web, previous });
    expect(tree(web)).toEqual(OLD_APP);
    expect(readFileSync(join(from, "public", "sw.js"), "utf8")).toBe("new worker");
  });

  it("refuses another app folder than the one the build was placed in", () => {
    newBuild();
    write(web, OLD_APP);
    place({ from, web, previous });
    const other = join(root, "other-app");
    write(other, OLD_APP);
    const placed = tree(web);
    expect(() => restore({ web: other, previous })).toThrow(/not in /);
    expect(tree(other)).toEqual(OLD_APP);
    expect(tree(web)).toEqual(placed);
  });

  it.each([
    ["a folder place did not fill", () => write(previous, { "notes.txt": "x" }), /has no readable/],
    ["a note of another program", () => write(previous, { [JOURNAL]: JSON.stringify({ steps: [] }) }), /not a note that place wrote/],
    [
      "a note with a path that leaves the app folder",
      () => write(previous, { [JOURNAL]: JSON.stringify({ placeBuild: 1, web, steps: [{ path: "../outside", hadPrevious: false }] }) }),
      /not a note that place wrote/,
    ],
  ])("refuses %s", (_name, arrange, message) => {
    write(web, OLD_APP);
    arrange();
    expect(() => restore({ web, previous })).toThrow(message);
    expect(tree(web)).toEqual(OLD_APP);
  });
});

describe("finish", () => {
  it("removes the previous folder after a place, and after a restore", () => {
    newBuild();
    write(web, OLD_APP);
    place({ from, web, previous });
    expect(finish({ previous })).toEqual({ ok: true, removed: true });
    expect(existsSync(previous)).toBe(false);
    expect(tree(web)[".next/BUILD_ID"]).toBe("new");

    newBuild();
    place({ from, web, previous });
    restore({ web, previous });
    expect(finish({ previous })).toEqual({ ok: true, removed: true });
    expect(existsSync(previous)).toBe(false);
  });

  it("has nothing to remove when the folder is absent", () => {
    expect(finish({ previous })).toEqual({ ok: true, removed: false });
  });

  it("does not remove a folder that place did not fill", () => {
    write(previous, { "notes.txt": "keep me" });
    expect(() => finish({ previous })).toThrow(/has no readable/);
    expect(tree(previous)).toEqual({ "notes.txt": "keep me" });
  });

  it("does not remove what a place that stopped half way still needs", () => {
    newBuild();
    write(web, OLD_APP);
    place({ from, web, previous });
    const file = join(previous, JOURNAL);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), state: "placing" }));
    expect(() => finish({ previous })).toThrow(/Run restore before finish/);
    expect(existsSync(join(previous, "old", ".next", "BUILD_ID"))).toBe(true);
  });

  // A folder without write permission keeps its files. Root may remove them anyway.
  const asRoot = process.getuid?.() === 0;

  it.skipIf(asRoot)("frees the previous folder at once, and names the entry it could not remove", () => {
    newBuild();
    write(web, { ...OLD_APP, ".next/kept/stays.txt": "stays" });
    place({ from, web, previous });
    chmodSync(join(previous, "old", ".next", "kept"), 0o555);
    const removing = `${previous}${REMOVING}`;
    const kept = () => join(removing, readdirSync(removing)[0], "old", ".next", "kept");
    try {
      expect(() => finish({ previous, waitMs: 0 })).toThrow(
        /previous is free again, and 1 of its entries could not be removed from .*previous\.removing\. The first is .*kept[\\/]stays\.txt \(unlink EACCES\)/,
      );
      // The name is free, so the next build can be placed and finished while the entry still stays.
      expect(existsSync(previous)).toBe(false);
      expect(Object.keys(tree(removing)).map((path) => path.replace(/^[^/]+\//, ""))).toEqual(["old/.next/kept/stays.txt"]);
      newBuild();
      place({ from, web, previous });
      expect(() => finish({ previous, waitMs: 0 })).toThrow(/stays\.txt \(unlink EACCES\)/);
      expect(existsSync(previous)).toBe(false);
    } finally {
      chmodSync(kept(), 0o755);
    }
    // Nothing refuses it now, so a finish removes what the two before it left.
    expect(finish({ previous })).toEqual({ ok: true, removed: true });
    expect(existsSync(removing)).toBe(false);
  });
});

describe("removeTree", () => {
  it("removes a folder with all it holds and says that nothing stays", () => {
    write(root, { "gone/a.txt": "a", "gone/deep/deeper/b.txt": "b" });
    mkdirSync(join(root, "gone", "empty"));
    expect(removeTree(join(root, "gone"))).toEqual([]);
    expect(existsSync(join(root, "gone"))).toBe(false);
    expect(removeTree(join(root, "gone"))).toEqual([]);
  });

  it("removes a link and leaves what it points to", () => {
    write(root, { "outside/keep.txt": "keep", "gone/a.txt": "a" });
    symlinkSync(join(root, "outside"), join(root, "gone", "link-to-folder"));
    symlinkSync(join(root, "outside", "keep.txt"), join(root, "gone", "link-to-file"));
    symlinkSync(join(root, "outside"), join(root, "top-link"));
    expect(removeTree(join(root, "gone"))).toEqual([]);
    expect(removeTree(join(root, "top-link"))).toEqual([]);
    expect(existsSync(join(root, "gone"))).toBe(false);
    expect(tree(join(root, "outside"))).toEqual({ "keep.txt": "keep" });
  });

  it.skipIf(process.getuid?.() === 0)("returns the entry that stays before the folders that hold it", () => {
    write(root, { "gone/free.txt": "free", "gone/locked/stays.txt": "stays" });
    const locked = join(root, "gone", "locked");
    chmodSync(locked, 0o555);
    try {
      expect(removeTree(join(root, "gone"), { waitMs: 0 })).toEqual([
        { call: "unlink", code: "EACCES", path: join(locked, "stays.txt") },
        { call: "rmdir", code: "ENOTEMPTY", path: locked },
        { call: "rmdir", code: "ENOTEMPTY", path: join(root, "gone") },
      ]);
      expect(tree(join(root, "gone"))).toEqual({ "locked/stays.txt": "stays" });
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});

describe("the small checks", () => {
  it.each([
    ["public/sw.js", null],
    ["next-env.d.ts", null],
    ["environment.d.ts", null],
    ["docs/node_modules.md", null],
    [".env", /settings file/],
    [".env.production", /settings file/],
    ["config/.env.local", /settings file/],
    ["node_modules/pkg/index.js", /under node_modules/],
    [".git/config", /under \.git/],
  ])("a build may bring %s: %s", (path, refusal) => {
    if (refusal) expect(refusedPath(path)).toMatch(refusal);
    else expect(refusedPath(path)).toBeNull();
  });

  it("a folder can be replaced with --with only when the build brings nothing into it", () => {
    expect(withProblem("node_modules", ["public/sw.js"])).toBeNull();
    expect(withProblem("pub", ["public/sw.js"])).toBeNull();
    expect(withProblem("public", ["public/sw.js"])).toMatch(/brings public\/sw\.js/);
    expect(withProblem("next-env.d.ts", ["next-env.d.ts"])).toMatch(/brings next-env\.d\.ts/);
    expect(withProblem("", [])).toMatch(/one folder/);
  });

  it("lists the files of a build outside its build folder", () => {
    newBuild({ "public/workers/extra.js": "x" });
    const listed = listBuild(from);
    expect(listed.manifest.commit).toBe(COMMIT);
    expect(listed.files).toEqual(["next-env.d.ts", "public/sw.js", "public/workers/extra.js"]);
  });

  it("reads the command line", () => {
    expect(parseArgs(["place", "--from", "f", "--web", "w", "--previous", "p"])).toEqual({ command: "place", withs: [], from: "f", web: "w", previous: "p" });
    expect(parseArgs(["place", "--from", "f", "--web", "w", "--previous", "p", "--with", "node_modules=/x=y"]).withs).toEqual([
      { name: "node_modules", folder: "/x=y" },
    ]);
    expect(parseArgs(["restore", "--web", "w", "--previous", "p"])).toMatchObject({ command: "restore", web: "w", previous: "p" });
    expect(parseArgs(["finish", "--previous", "p"])).toMatchObject({ command: "finish", previous: "p" });
  });

  it.each([
    [[]],
    [["remove", "--previous", "p"]],
    [["place", "--from", "f", "--web", "w"]],
    [["place", "--from", "f", "--web", "w", "--previous"]],
    [["place", "--from", "f", "--from", "g", "--web", "w", "--previous", "p"]],
    [["restore", "--web", "w", "--previous", "p", "--with", "a=b"]],
    [["finish", "--previous", "p", "--web", "w"]],
    [["finish", "previous", "p"]],
  ])("refuses the command line %j", (argv) => {
    expect(() => parseArgs(argv)).toThrow(/usage/);
  });

  it.each([["node_modules"], ["=folder"], ["name="]])("refuses --with %s", (value) => {
    expect(() => parseArgs(["place", "--from", "f", "--web", "w", "--previous", "p", "--with", value])).toThrow(/<name>=<folder>/);
  });
});

describe("as a command", () => {
  // Two starts of Node and no more, each with no limit a busy machine could pass: the steps
  // themselves are tested above without a new process.
  it(
    "prints one line of JSON and exits 0, and exits 1 with the reason when it refuses",
    () => {
      newBuild();
      write(web, OLD_APP);
      const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
      // The first start reaches the script through a linked folder, as a server with a linked app folder does.
      symlinkSync(dirname(SCRIPT), join(root, "scripts"));
      const placed = run(join(root, "scripts", "place-build.mjs"), "place", "--from", from, "--web", web, "--previous", previous);
      expect(placed.status).toBe(0);
      expect(JSON.parse(placed.stdout)).toMatchObject({ ok: true, commit: COMMIT, replaced: [".next", "public/sw.js"] });
      expect(tree(web)[".next/BUILD_ID"]).toBe("new");
      const again = run(SCRIPT, "place", "--from", from, "--web", web, "--previous", previous);
      expect(again.status).toBe(1);
      expect(again.stderr).toMatch(/^place-build: .*is not empty/);
      expect(again.stdout).toBe("");
    },
    120_000,
  );
});
