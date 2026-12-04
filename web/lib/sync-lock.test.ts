/**
 * The sync lock as soma takes it (#1281): one `app_cache` row under hevy2garmin's key, a second
 * run refused without running, and the row gone once the work ends, however it ends.
 */
import { describe, expect, it, vi } from "vitest";
import type { QueryFn } from "./db";
import { PIPELINE_MAX_HOLD_MS, runPipelineGarminSteps, syncLockHeld, withGarminSyncLock } from "./sync-lock";

/** `app_cache` in memory, answering the lock's three statements the way Postgres does. */
function fakeAppCache() {
  const rows = new Map<string, { token?: string; takenAt?: number }>();
  const sql = (async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    if (text.startsWith("INSERT INTO app_cache")) {
      const [key, value, cutoff] = v as [string, string, number];
      const current = rows.get(key);
      if (current?.token != null && (current.takenAt ?? 0) > cutoff) return [];
      const next = JSON.parse(value);
      rows.set(key, next);
      return [{ token: next.token }];
    }
    if (text.startsWith("DELETE FROM app_cache")) {
      const [key, token] = v as [string, string];
      if (rows.get(key)?.token === token) rows.delete(key);
      return [];
    }
    if (text.startsWith("SELECT value->>'takenAt'")) {
      const [key] = v as [string];
      const current = rows.get(key);
      return current?.token != null ? [{ taken_at: String(current.takenAt) }] : [];
    }
    if (text.startsWith("UPDATE app_cache")) {
      const [now, key, token] = v as [number, string, string];
      const current = rows.get(key);
      if (current?.token !== token) return [];
      current.takenAt = now;
      return [{ key }];
    }
    throw new Error(`unexpected statement: ${text}`);
  }) as unknown as QueryFn;
  return { sql, rows };
}

describe("withGarminSyncLock", () => {
  it("runs the work under the sync_lock:sync row and removes the row afterwards", async () => {
    const db = fakeAppCache();
    let seen: string[] = [];
    const run = await withGarminSyncLock(db.sql, async () => {
      seen = [...db.rows.keys()];
      return 42;
    });

    expect(run).toEqual({ ran: true, value: 42 });
    expect(seen).toEqual(["sync_lock:sync"]);
    expect(db.rows.size).toBe(0);
  });

  it("refuses a second run without running it while the first holds the lock", async () => {
    const db = fakeAppCache();
    const second = vi.fn(async () => "never");
    let inner: unknown = null;
    await withGarminSyncLock(db.sql, async () => {
      inner = await withGarminSyncLock(db.sql, second);
    });

    expect(inner).toEqual({ ran: false, value: null });
    expect(second).not.toHaveBeenCalled();
  });

  it("releases the lock when the work throws, and the error still reaches the caller", async () => {
    const db = fakeAppCache();
    await expect(
      withGarminSyncLock(db.sql, async () => {
        throw new Error("Garmin said no");
      }),
    ).rejects.toThrow("Garmin said no");
    expect(db.rows.size).toBe(0);
  });
});

describe("runPipelineGarminSteps", () => {
  it("runs the steps under the lock for up to an hour", async () => {
    const lock = vi.fn(async (_sql: unknown, fn: () => Promise<unknown>, opts?: { maxHoldMs?: number }) => ({ ran: true as const, value: await fn(), opts }));
    const steps = vi.fn(async () => {});
    const failures: string[] = [];
    expect(await runPipelineGarminSteps({} as QueryFn, steps, failures, lock as never)).toBe("ran");
    expect(steps).toHaveBeenCalledTimes(1);
    expect(lock.mock.calls[0][2]).toEqual({ maxHoldMs: PIPELINE_MAX_HOLD_MS });
    expect(failures).toEqual([]);
  });

  it("skips the steps while another run holds the lock, and that is not a failure", async () => {
    const steps = vi.fn(async () => {});
    const failures: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const busy = async () => ({ ran: false as const, value: null });
    expect(await runPipelineGarminSteps({} as QueryFn, steps, failures, busy as never)).toBe("busy");
    expect(steps).not.toHaveBeenCalled();
    expect(failures).toEqual([]);
    expect(log).toHaveBeenCalledWith("[sync] Garmin steps skipped: another sync holds the lock");
    log.mockRestore();
  });

  it("reports the steps as run when the lock could not be released after them (hevy2garmin#836)", async () => {
    const db = fakeAppCache();
    const sql = (async (strings: TemplateStringsArray, ...v: unknown[]) => {
      if (strings.join("?").includes("DELETE FROM app_cache")) throw new Error("connection reset");
      return (db.sql as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>)(strings, ...v);
    }) as unknown as QueryFn;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failures: string[] = [];
      let ran = 0;
      const out = await runPipelineGarminSteps(sql, async () => void ran++, failures);

      expect(out).toBe("ran");
      expect(ran).toBe(1);
      expect(failures).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("connection reset"));
    } finally {
      warn.mockRestore();
    }
  });

  it("⛔ never runs the steps unlocked when the lock cannot be taken, and records the failure", async () => {
    const steps = vi.fn(async () => {});
    const failures: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = async () => {
      throw new Error("relation app_cache does not exist");
    };
    expect(await runPipelineGarminSteps({} as QueryFn, steps, failures, broken as never)).toBe("lock_error");
    expect(steps).not.toHaveBeenCalled();
    expect(failures).toEqual(["sync-lock: relation app_cache does not exist"]);
    err.mockRestore();
  });
});

describe("syncLockHeld", () => {
  const NOW = 1_800_000_000_000;
  it("reads a fresh row as held, and a row past the stale period or a missing one as free", async () => {
    const db = fakeAppCache();
    expect(await syncLockHeld(db.sql, NOW)).toBe(false);
    db.rows.set("sync_lock:sync", { token: "t", takenAt: NOW - 299_000 });
    expect(await syncLockHeld(db.sql, NOW)).toBe(true);
    db.rows.set("sync_lock:sync", { token: "t", takenAt: NOW - 300_000 });
    expect(await syncLockHeld(db.sql, NOW)).toBe(false);
  });

  it("agrees with the lock itself while a run holds it", async () => {
    const db = fakeAppCache();
    let inside = false;
    await withGarminSyncLock(db.sql, async () => {
      inside = await syncLockHeld(db.sql);
    });
    expect(inside).toBe(true);
    expect(await syncLockHeld(db.sql)).toBe(false);
  });
});
