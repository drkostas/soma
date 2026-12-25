import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOGIN = "me@example.org";
const ALL = {
  authorization: "Bearer app-token",
  "tailscale-user-login": LOGIN,
  "x-soma-tz": "Asia/Tokyo",
  "x-forwarded-for": "198.51.100.7",
  "user-agent": "okhttp/4.12",
};
const T0 = Date.parse("2026-03-04T05:06:07.000Z");

let dir: string;
let file: string;
let env: Record<string, string>;
let noteAppAsked: typeof import("./app-asked").noteAppAsked;

const without = (name: string) => new Headers(Object.entries(ALL).filter(([k]) => k !== name));
const note = (headers: Headers, at = T0) => noteAppAsked({ headers }, undefined, env, at);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "app-asked-"));
  file = path.join(dir, "state", "asked");
  env = { SOMA_API_TOKEN: "app-token", SOMA_CHAT_TAILNET_LOGIN: LOGIN, SOMA_APP_ASKED_FILE: file };
  vi.resetModules(); // the minute is counted from the last note, which the module holds
  ({ noteAppAsked } = await import("./app-asked"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("the time of the app's last request", () => {
  it("is the only thing the file holds", async () => {
    await note(new Headers(ALL));
    expect(readFileSync(file, "utf8")).toBe("2026-03-04T05:06:07.000Z\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(path.dirname(file))).toEqual(["asked"]);
  });

  it.each(["authorization", "tailscale-user-login", "x-soma-tz"])("is not noted without %s", (name) => {
    expect(note(without(name))).toBeNull();
  });

  it.each([
    ["another token", { ...ALL, authorization: "Bearer app-token2" }],
    ["another person of the tailnet", { ...ALL, "tailscale-user-login": "you@example.org" }],
    ["an empty time zone", { ...ALL, "x-soma-tz": " " }],
  ])("is not noted for %s", (_what, headers) => {
    expect(note(new Headers(headers))).toBeNull();
  });

  it("is not noted when the file, the token or the login is not configured", () => {
    for (const name of Object.keys(env)) {
      const was = env[name];
      env[name] = " ";
      expect(note(new Headers(ALL)), name).toBeNull();
      env[name] = was;
    }
  });

  it("moves once a minute, and a request that is not the app's does not use the minute up", async () => {
    expect(note(without("x-soma-tz"))).toBeNull();
    await note(new Headers(ALL));
    expect(note(new Headers(ALL), T0 + 59_999)).toBeNull();
    await note(new Headers(ALL), T0 + 60_000);
    expect(readFileSync(file, "utf8")).toBe("2026-03-04T05:07:07.000Z\n");
  });

  it("says why it could not be written, and nothing about the request", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    writeFileSync(path.join(dir, "state"), "a file where the folder should be");
    await note(new Headers(ALL));
    expect(log.mock.calls).toEqual([[expect.stringMatching(/^\[app-asked\] the time could not be written: E[A-Z]+$/)]]);
  });
});
