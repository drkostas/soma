/**
 * Signing out of the dashboard (#1282). A server action can be called from any page, so sign out
 * everywhere checks the session itself, and it never signs this browser out when the other
 * browsers were not signed out.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as unknown,
  signOut: vi.fn(),
  raise: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: async () => h.session, signOut: h.signOut }));
vi.mock("@/lib/db", () => ({ getDb: () => "sql" }));
vi.mock("@/lib/session-epoch", () => ({ raiseSessionEpoch: h.raise }));

import { signOutEverywhere, signOutHere } from "./session-actions";

beforeEach(() => {
  h.session = { user: { name: "owner" } };
  h.signOut.mockReset();
  h.raise.mockReset();
});

describe("signOutEverywhere", () => {
  it("raises the epoch, then signs this browser out to the login page", async () => {
    h.raise.mockResolvedValue({ n: 3, at: 0 });
    await signOutEverywhere(null);
    expect(h.raise).toHaveBeenCalledWith("sql");
    expect(h.signOut).toHaveBeenCalledWith({ redirectTo: "/login" });
    expect(h.raise.mock.invocationCallOrder[0]).toBeLessThan(h.signOut.mock.invocationCallOrder[0]);
  });

  it("refuses without a session and changes nothing", async () => {
    h.session = null;
    expect(await signOutEverywhere(null)).toEqual({ error: "Sign in first." });
    expect(h.raise).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it("says every browser is still signed in when the epoch could not be raised", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    h.raise.mockRejectedValue(new Error("read-only transaction"));
    const state = await signOutEverywhere(null);
    expect(state?.error).toContain("every browser is still signed in");
    expect(h.signOut).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("signOutHere", () => {
  it("signs this browser out to the login page", async () => {
    await signOutHere();
    expect(h.signOut).toHaveBeenCalledWith({ redirectTo: "/login" });
    expect(h.raise).not.toHaveBeenCalled();
  });
});
