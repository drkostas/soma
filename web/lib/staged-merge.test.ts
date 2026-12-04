/**
 * Staged watch merges (#1281): a run that left a workout waiting for its watch recording checks
 * again, stops as soon as nothing waits, and never lets the pipeline exit during a wait.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UploadOutcome } from "./hevy-upload";
import type { QueryFn } from "./db";
import { heldSleep, lockedStagedPass, stageWatchMerges, stagedLog, stagedMergeEnabled, waitingForWatch } from "./staged-merge";

const CONFIG = { delaySeconds: 300, retryIntervalSeconds: 600, maxAttempts: 3, maxInFlight: 4 };
const waiting = (hevyId: string): UploadOutcome => ({ hevyId, status: "deferred", waitingForWatch: true });
const run = (...outcomes: UploadOutcome[]) => ({ outcomes });
const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

afterEach(() => vi.restoreAllMocks());

describe("waitingForWatch", () => {
  it("lists only the workouts deferred for their watch recording", () => {
    expect(
      waitingForWatch(
        run(
          waiting("a"),
          { hevyId: "b", status: "deferred", reason: "Garmin could not be asked" },
          { hevyId: "c", status: "merged", activityId: 1 },
          waiting("d"),
        ),
      ),
    ).toEqual(["a", "d"]);
  });
});

describe("stageWatchMerges", () => {
  it("stages nothing when nothing waits", async () => {
    const pass = vi.fn();
    expect(await stageWatchMerges(run({ hevyId: "a", status: "merged" }), { pass, config: CONFIG, sleep: async () => {}, log: quiet })).toBeNull();
    expect(await stageWatchMerges(null, { pass, config: CONFIG, sleep: async () => {}, log: quiet })).toBeNull();
    expect(pass).not.toHaveBeenCalled();
  });

  it("waits 5 minutes, then 10 between passes, and stops once the workout merged", async () => {
    const sleeps: number[] = [];
    const pass = vi
      .fn()
      .mockResolvedValueOnce(run(waiting("a")))
      .mockResolvedValueOnce(run({ hevyId: "a", status: "merged", activityId: 9 }));
    const end = await stageWatchMerges(run(waiting("a")), {
      pass,
      config: CONFIG,
      sleep: async (ms) => void sleeps.push(ms),
      log: quiet,
    });

    expect(end).toEqual({ outcome: "done", attempt: 2, status: "synced" });
    expect(pass).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([300_000, 600_000]);
  });

  it("tries again when another sync holds the lock or a pass throws, and gives up after the last", async () => {
    const pass = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("HTTP 503")).mockResolvedValueOnce(run(waiting("a")));
    const end = await stageWatchMerges(run(waiting("a")), { pass, config: CONFIG, sleep: async () => {}, log: quiet });

    expect(end).toMatchObject({ outcome: "gave_up", attempts: 3, last: "merge_pending" });
    expect(pass).toHaveBeenCalledTimes(3);
  });

  it("records a run that never got the lock as busy, not as waiting", async () => {
    const pass = vi.fn().mockResolvedValue(null);
    const end = await stageWatchMerges(run(waiting("a")), { pass, config: CONFIG, sleep: async () => {}, log: quiet });

    expect(end).toEqual({ outcome: "gave_up", attempts: 3, last: "busy" });
  });

  it("ends with the error, not as synced, when a waiting workout's upload failed", async () => {
    const pass = vi.fn().mockResolvedValueOnce(run({ hevyId: "a", status: "error", error: "HTTP 500" }, { hevyId: "old", status: "uploaded" }));
    const end = await stageWatchMerges(run(waiting("a")), { pass, config: CONFIG, sleep: async () => {}, log: quiet });

    expect(end).toEqual({ outcome: "done", attempt: 1, status: "error" });
  });

  it("does not blame the staged passes for an error on a workout that never waited", async () => {
    const pass = vi.fn().mockResolvedValueOnce(run({ hevyId: "a", status: "merged" }, { hevyId: "old", status: "error" }));
    const end = await stageWatchMerges(run(waiting("a")), { pass, config: CONFIG, sleep: async () => {}, log: quiet });

    expect(end).toEqual({ outcome: "done", attempt: 1, status: "synced" });
  });

  it("keeps going for a workout a later pass found waiting", async () => {
    const pass = vi
      .fn()
      .mockResolvedValueOnce(run({ hevyId: "a", status: "merged" }, waiting("b")))
      .mockResolvedValueOnce(run({ hevyId: "b", status: "merged" }));
    const end = await stageWatchMerges(run(waiting("a")), { pass, config: CONFIG, sleep: async () => {}, log: quiet });

    expect(end).toEqual({ outcome: "done", attempt: 2, status: "synced" });
  });
});

describe("the pipeline's own wait and log", () => {
  it("⛔ stageWatchMerges waits with heldSleep unless told otherwise, so the pipeline stays alive", async () => {
    const real = globalThis.setTimeout;
    const timers: Array<{ ms: number | undefined; t: { hasRef(): boolean } }> = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      const t = real(fn, ms);
      timers.push({ ms, t: t as unknown as { hasRef(): boolean } });
      return t;
    }) as typeof setTimeout);
    const pass = vi.fn().mockResolvedValue(run({ hevyId: "a", status: "merged" }));
    await stageWatchMerges(run(waiting("a")), {
      pass,
      config: { delaySeconds: 0.007, retryIntervalSeconds: 0.007, maxAttempts: 1, maxInFlight: 1 },
      log: quiet,
    });

    const waits = timers.filter((x) => x.ms === 7);
    expect(waits).toHaveLength(1);
    expect(waits[0].t.hasRef()).toBe(true);
  });

  it("⛔ heldSleep keeps the process alive while it waits, unlike the engine's unref'd timer", async () => {
    const real = globalThis.setTimeout;
    let timer: { hasRef(): boolean } | undefined;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      const t = real(fn, ms);
      timer = t as unknown as { hasRef(): boolean };
      return t;
    }) as typeof setTimeout);
    // Read once heldSleep has returned, so an unref() on the timer it made would show.
    const waiting = heldSleep(1);
    expect(timer?.hasRef()).toBe(true);
    await waiting;
  });

  it("writes the runner's lines in the sync log's form", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    stagedLog.info("[webhook] attempt 1/3: no watch activity on Garmin yet");
    expect(log).toHaveBeenCalledWith("[sync] staged attempt 1/3: no watch activity on Garmin yet");
  });
});

describe("lockedStagedPass", () => {
  const free = async (_sql: unknown, fn: () => Promise<unknown>) => ({ ran: true as const, value: await fn() });
  const steps = (outcomes: UploadOutcome[]) => {
    const order: string[] = [];
    return {
      order,
      pullHevy: vi.fn(async () => void order.push("pull")),
      upload: vi.fn(async () => (order.push("upload"), { outcomes })),
      afterLanding: vi.fn(async () => void order.push("after")),
    };
  };

  it("pulls Hevy before the upload, and describes and notifies after a workout landed on Garmin", async () => {
    const s = steps([{ hevyId: "a", status: "merged", activityId: 9 }]);
    const out = await lockedStagedPass({} as QueryFn, s, free as never)();
    expect(s.order).toEqual(["pull", "upload", "after"]);
    expect(out).toEqual({ outcomes: [{ hevyId: "a", status: "merged", activityId: 9 }] });
  });

  it("describes and notifies nothing when nothing landed", async () => {
    const s = steps([waiting("a"), { hevyId: "b", status: "error", error: "HTTP 503" }]);
    await lockedStagedPass({} as QueryFn, s, free as never)();
    expect(s.order).toEqual(["pull", "upload"]);
  });

  it("runs nothing and answers null while another run holds the lock", async () => {
    const s = steps([]);
    const busy = async () => ({ ran: false as const, value: null });
    expect(await lockedStagedPass({} as QueryFn, s, busy as never)()).toBeNull();
    expect(s.order).toEqual([]);
  });
});

describe("stagedMergeEnabled", () => {
  it("is on unless SOMA_STAGED_MERGE is off", () => {
    expect(stagedMergeEnabled({})).toBe(true);
    expect(stagedMergeEnabled({ SOMA_STAGED_MERGE: "on" })).toBe(true);
    expect(stagedMergeEnabled({ SOMA_STAGED_MERGE: "off" })).toBe(false);
  });
});
