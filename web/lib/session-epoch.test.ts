import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySessionEpoch,
  currentSessionEpoch,
  forgetSessionEpoch,
  freshSessionEpoch,
  raiseSessionEpoch,
  readSessionEpoch,
  SESSION_EPOCH_KEY,
  SESSION_EPOCH_READ_TIMEOUT_MS,
  SESSION_EPOCH_RETRY_MS,
  SESSION_EPOCH_TTL_MS,
  type SessionEpoch,
} from "./session-epoch";

beforeEach(() => forgetSessionEpoch());
afterEach(() => vi.useRealTimers());

function rowsSql(rows: Record<string, unknown>[] | Error) {
  const seen: { text: string; values: unknown[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    seen.push({ text: strings.join("?").replace(/\s+/g, " ").trim(), values });
    if (rows instanceof Error) throw rows;
    return rows;
  }) as never;
  return { sql, seen };
}

const epoch = (n: number, at: number | null = null): SessionEpoch => ({ n, at });

describe("readSessionEpoch", () => {
  it("is 0 before the epoch was ever raised", async () => {
    expect(await readSessionEpoch(rowsSql([]).sql)).toEqual(epoch(0));
  });

  it("reads the stored epoch, as an object or as text, with or without the time it was raised", async () => {
    const db = rowsSql([{ value: { n: 3, at: 1_700_000_000_000 } }]);
    expect(await readSessionEpoch(db.sql)).toEqual(epoch(3, 1_700_000_000_000));
    expect(db.seen[0].values).toEqual([SESSION_EPOCH_KEY]);
    expect(await readSessionEpoch(rowsSql([{ value: '{"n": 4}' }]).sql)).toEqual(epoch(4));
  });

  it("is null, never a guess, when the row cannot be read or makes no sense", async () => {
    expect(await readSessionEpoch(rowsSql(new Error("connection refused")).sql)).toBeNull();
    expect(await readSessionEpoch(rowsSql([{ value: { n: "x" } }]).sql)).toBeNull();
    expect(await readSessionEpoch(rowsSql([{ value: { n: -1 } }]).sql)).toBeNull();
    expect(await readSessionEpoch(rowsSql([{ value: "not json" }]).sql)).toBeNull();
  });
});

describe("raiseSessionEpoch", () => {
  it("raises it in one statement, records when, and returns the new value", async () => {
    const db = rowsSql([{ value: { n: 5, at: 1_700_000_000_000 } }]);
    expect(await raiseSessionEpoch(db.sql)).toEqual(epoch(5, 1_700_000_000_000));
    expect(db.seen).toHaveLength(1);
    expect(db.seen[0].text).toContain("ON CONFLICT (key) DO UPDATE");
    expect(db.seen[0].text).toContain("COALESCE((app_cache.value->>'n')::int, 0) + 1");
    expect(db.seen[0].text).toContain("'at', (extract(epoch FROM NOW()) * 1000)::bigint");
  });

  it("throws when nothing comes back, so nobody is told they were signed out", async () => {
    await expect(raiseSessionEpoch(rowsSql([]).sql)).rejects.toThrow("not returned");
    await expect(raiseSessionEpoch(rowsSql(new Error("read-only")).sql)).rejects.toThrow("read-only");
  });
});

describe("currentSessionEpoch", () => {
  const T = 1_000_000;

  it("reads once per TTL, then again", async () => {
    const read = vi.fn(async () => epoch(2));
    expect(await currentSessionEpoch(read, T)).toEqual(epoch(2));
    expect(await currentSessionEpoch(read, T + SESSION_EPOCH_TTL_MS - 1)).toEqual(epoch(2));
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(epoch(3));
    expect(await currentSessionEpoch(read, T + SESSION_EPOCH_TTL_MS)).toEqual(epoch(3));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("gives the last epoch it knew when a read fails, and null when it knew none", async () => {
    expect(await currentSessionEpoch(async () => null, T)).toBeNull();
    forgetSessionEpoch();
    await currentSessionEpoch(async () => epoch(4), T);
    expect(await currentSessionEpoch(async () => null, T + SESSION_EPOCH_TTL_MS)).toEqual(epoch(4));
  });

  it("does not read again within the retry wait after a failed read, then does", async () => {
    const read = vi.fn(async (): Promise<SessionEpoch | null> => null);
    await currentSessionEpoch(read, T);
    await currentSessionEpoch(read, T + SESSION_EPOCH_RETRY_MS - 1);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(epoch(1));
    expect(await currentSessionEpoch(read, T + SESSION_EPOCH_RETRY_MS)).toEqual(epoch(1));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("counts a read that does not answer in time as unknown, so a slow database holds up no page", async () => {
    vi.useFakeTimers();
    const pending = currentSessionEpoch(() => new Promise<SessionEpoch | null>(() => {}), T);
    await vi.advanceTimersByTimeAsync(SESSION_EPOCH_READ_TIMEOUT_MS);
    expect(await pending).toBeNull();
  });

  it("counts a read that throws as unknown", async () => {
    expect(await currentSessionEpoch(async () => Promise.reject(new Error("boom")), T)).toBeNull();
  });

  it("knows an epoch raised in this copy at once, without waiting for the TTL", async () => {
    const read = vi.fn(async () => epoch(1));
    await currentSessionEpoch(read, Date.now());
    await raiseSessionEpoch(rowsSql([{ value: { n: 2, at: 5 } }]).sql);
    expect(await currentSessionEpoch(read, Date.now())).toEqual(epoch(2, 5));
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("freshSessionEpoch", () => {
  it("reads even when a reading is remembered, and remembers the new one", async () => {
    await currentSessionEpoch(async () => epoch(1), 0);
    const read = vi.fn(async () => epoch(2));
    expect(await freshSessionEpoch(read, 1)).toEqual(epoch(2));
    expect(read).toHaveBeenCalledOnce();
    expect(await currentSessionEpoch(async () => epoch(9), 2)).toEqual(epoch(2));
  });

  it("reads even within the retry wait", async () => {
    await currentSessionEpoch(async () => null, 0);
    expect(await freshSessionEpoch(async () => epoch(3), 1)).toEqual(epoch(3));
  });
});

describe("applySessionEpoch", () => {
  const token = { sub: "1", name: "owner" };
  const NOW = 1_700_000_000_000;

  it("stamps the current epoch at sign-in", () => {
    expect(applySessionEpoch(token, true, epoch(2))).toEqual({ ...token, epoch: 2, epochPending: undefined, signedInAt: undefined });
  });

  it("keeps a session signed in under the current epoch or a later one", () => {
    const t = { ...token, epoch: 2 };
    expect(applySessionEpoch(t, false, epoch(2))).toBe(t);
    expect(applySessionEpoch(t, false, epoch(1))).toBe(t);
  });

  it("ends a session from before the last sign-out-everywhere", () => {
    expect(applySessionEpoch({ ...token, epoch: 1 }, false, epoch(2))).toBeNull();
  });

  it("treats a session from before this check as epoch 0", () => {
    expect(applySessionEpoch(token, false, epoch(0))).toBe(token);
    expect(applySessionEpoch(token, false, epoch(1))).toBeNull();
  });

  it("ends a session whose epoch makes no sense", () => {
    expect(applySessionEpoch({ ...token, epoch: "x" }, false, epoch(0))).toBeNull();
  });

  it("keeps every session when the epoch cannot be read", () => {
    const t = { ...token, epoch: 0 };
    expect(applySessionEpoch(t, false, null)).toBe(t);
  });

  describe("a sign-in while the epoch cannot be read", () => {
    const pending = applySessionEpoch(token, true, null, NOW)!;

    it("is marked pending with the time of the sign-in, not given epoch 0", () => {
      expect(pending).toMatchObject({ epochPending: true, signedInAt: NOW });
      expect((pending as Record<string, unknown>).epoch).toBeUndefined();
    });

    it("stays pending while the epoch still cannot be read", () => {
      expect(applySessionEpoch(pending, false, null)).toBe(pending);
    });

    it("takes the current epoch at its first good read, so the owner is not signed out", () => {
      expect(applySessionEpoch(pending, false, epoch(3, NOW - 60_000))).toMatchObject({
        epoch: 3,
        epochPending: undefined,
        signedInAt: undefined,
      });
      expect(applySessionEpoch(pending, false, epoch(3))).toMatchObject({ epoch: 3 });
    });

    it("ends if the epoch was raised after it signed in", () => {
      expect(applySessionEpoch(pending, false, epoch(4, NOW + 1))).toBeNull();
    });

    it("ends if its sign-in time makes no sense and the epoch says when it was raised", () => {
      expect(applySessionEpoch({ ...pending, signedInAt: "x" }, false, epoch(4, NOW))).toBeNull();
    });
  });
});
