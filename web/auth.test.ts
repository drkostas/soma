/**
 * The sign-out-everywhere check in the auth callback (#1282): a sign-in reads the epoch fresh,
 * every other session read uses the remembered one, and a session from before the last raise ends.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  config: null as null | { callbacks: { jwt: (a: { token: Record<string, unknown>; account?: unknown }) => unknown } },
  stored: { n: 1, at: null as number | null } as { n: number; at: number | null } | Error,
  reads: 0,
}));

vi.mock("next-auth", () => ({
  default: (config: typeof h.config) => {
    h.config = config;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock("next-auth/providers/github", () => ({ default: () => ({ id: "github" }) }));
vi.mock("@/lib/db", () => ({
  getDb: () => async () => {
    h.reads++;
    if (h.stored instanceof Error) throw h.stored;
    return [{ value: h.stored }];
  },
}));

import { forgetSessionEpoch } from "@/lib/session-epoch";
import "./auth";

const jwt = (token: Record<string, unknown>, account?: unknown) => h.config!.callbacks.jwt({ token, account });

beforeEach(() => {
  forgetSessionEpoch();
  h.stored = { n: 1, at: null };
  h.reads = 0;
});

describe("the auth callback", () => {
  it("stamps a sign-in with the epoch it reads then", async () => {
    expect(await jwt({ sub: "1" }, { provider: "github" })).toMatchObject({ sub: "1", epoch: 1 });
  });

  it("reads the epoch fresh at sign-in, even with a reading remembered", async () => {
    await jwt({ sub: "1", epoch: 1 });
    h.stored = { n: 2, at: null };
    expect(await jwt({ sub: "1" }, { provider: "github" })).toMatchObject({ epoch: 2 });
    expect(h.reads).toBe(2);
  });

  it("reuses the remembered epoch for ordinary session reads", async () => {
    await jwt({ sub: "1", epoch: 1 });
    await jwt({ sub: "1", epoch: 1 });
    expect(h.reads).toBe(1);
  });

  it("ends a session from before the last sign-out-everywhere", async () => {
    h.stored = { n: 2, at: null };
    expect(await jwt({ sub: "1", epoch: 1 })).toBeNull();
  });

  it("keeps the session, and marks a sign-in pending, when the database cannot be read", async () => {
    h.stored = new Error("connection refused");
    expect(await jwt({ sub: "1", epoch: 0 })).toMatchObject({ sub: "1", epoch: 0 });
    forgetSessionEpoch();
    expect(await jwt({ sub: "1" }, { provider: "github" })).toMatchObject({ epochPending: true });
  });
});
