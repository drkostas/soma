/**
 * Sync Now (#1281): refused while a run holds the sync lock, started otherwise. It used to look
 * for a sync_log row the pipeline no longer writes, so it never refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ lockRow: null as null | { taken_at: string | null } }));
vi.mock("@/lib/db", () => ({
  getDb: () => async (strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (text.includes("FROM app_cache")) return h.lockRow ? [h.lockRow] : [];
    throw new Error(`unexpected statement: ${text}`);
  },
}));

import { POST } from "./route";
import { SYNC_BUSY_MESSAGE } from "@/lib/sync-lock";

const fetchMock = vi.fn();

beforeEach(() => {
  h.lockRow = null;
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GITHUB_PAT", "gh-test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/sync", () => {
  it("answers 409 and starts nothing while a run holds the sync lock", async () => {
    h.lockRow = { taken_at: String(Date.now() - 60_000) };
    const res = await POST();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ started: false, reason: SYNC_BUSY_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts a run when the lock row is older than the stale period, as the engine would take it", async () => {
    h.lockRow = { taken_at: String(Date.now() - 6 * 60_000) };
    expect((await POST()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("starts a run when no run holds the lock", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ started: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ event_type: "sync-trigger" });
  });
});
