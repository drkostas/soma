/**
 * Gym workouts the watch recorded too (#1267 to #1272).
 *
 * The engine runs for real here (the overlap match, the three strategies, the replace guard, the
 * heart-rate read from a FIT). Only Garmin and the database are fakes.
 */
import { describe, it, expect, vi } from "vitest";
import {
  generateFit,
  type CandidateActivity,
  type GarminGateway,
  type HrPoint,
  type MergeStore,
  type WatchStrategy,
} from "hevy2garmin";
import type { QueryFn } from "./db";
import type { UploadCandidate, UploadOutcome } from "./hevy-upload";
import { NO_MATCH_REASON, syncWorkoutWithWatch, type WatchSyncContext } from "./watch-sync";
import { WATCH_HR_SOURCE } from "./gym-watch";

/** Three hours ago, so the watch's recording counts as finished. */
const START = new Date(Date.now() - 3 * 3600 * 1000);
const END = new Date(START.getTime() + 3600 * 1000);
const garminTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);

const WORKOUT = {
  title: "Push day",
  start_time: START.toISOString(),
  end_time: END.toISOString(),
  exercises: [{ title: "Bench Press (Barbell)", sets: [{ type: "normal", reps: 10, weight_kg: 60 }, { type: "normal", reps: 8, weight_kg: 70 }] }],
};

const CANDIDATE: UploadCandidate = {
  hevyId: "w1",
  hevyTitle: "Push day",
  workout: WORKOUT,
  hrSamples: [],
  hrSource: "daily",
  workoutDate: START.toISOString().slice(0, 10),
  strengthLoad: null,
};

/** The watch's recording of the session: it started two minutes in and covers it. */
const WATCH: CandidateActivity = {
  activityId: 777,
  duration: 3600,
  startTimeGMT: garminTime(new Date(START.getTime() + 2 * 60000)),
  activityType: { typeKey: "strength_training" },
  manufacturer: "GARMIN",
  calories: 720,
  averageHR: 118.4,
  maxHR: 161.6,
};

/** Heart rate the watch recorded, every 30 seconds for the hour. */
const WATCH_HR: HrPoint[] = Array.from({ length: 120 }, (_, i) => ({ time: i * 30, hr: 100 + (i % 40) }));
const watchFit = () => generateFit(WORKOUT, WATCH_HR).fit;

/** A query function that answers by statement text and records every call. */
function fakeSql(claimed: string[] = []) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    calls.push({ text, values });
    if (text.includes("FROM workout_enrichment") && text.includes("UNION")) return claimed.map((id) => ({ id }));
    return [];
  }) as unknown as QueryFn;
  const enrichmentUpdate = () => calls.find((c) => c.text.includes("UPDATE workout_enrichment"));
  return { sql, calls, enrichmentUpdate };
}

function fakeGateway(activities: CandidateActivity[] | Error, fit: Uint8Array | null = null) {
  return {
    findExistingActivity: vi.fn(async () => null as number | null),
    upload: vi.fn(async () => ({ uploadId: 1, activityId: 555 as number | null })),
    rename: vi.fn(async () => {}),
    describe: vi.fn(async () => {}),
    activitiesByDate: vi.fn(async (): Promise<CandidateActivity[]> => {
      if (activities instanceof Error) throw activities;
      return activities;
    }),
    exerciseSets: vi.fn(async () => ({ exerciseSets: [] })),
    putExerciseSets: vi.fn(async () => {}),
    deleteActivity: vi.fn(async () => {}),
    activityFit: vi.fn(async () => fit),
    activity: vi.fn(async () => null as CandidateActivity | null),
  } satisfies GarminGateway;
}

function memoryStore(): MergeStore {
  const backups = new Map<number, Record<string, unknown>>();
  let failures = 0;
  return {
    loadMergeBackup: async (id) => backups.get(id) ?? null,
    saveMergeBackup: async (id, sets) => void backups.set(id, sets),
    clearMergeBackup: async (id) => void backups.delete(id),
    loadMergeFailures: async () => failures,
    saveMergeFailures: async (n) => void (failures = n),
  };
}

function setup(opts: { strategy?: WatchStrategy; activities?: CandidateActivity[] | Error; fit?: Uint8Array | null; claimed?: string[] } = {}) {
  const db = fakeSql(opts.claimed ?? []);
  const gateway = fakeGateway(opts.activities ?? [WATCH], opts.fit ?? null);
  const upload = vi.fn(async (c: UploadCandidate, _exclude: string[]): Promise<UploadOutcome> => ({
    hevyId: c.hevyId,
    status: "uploaded",
    activityId: 555,
  }));
  const deleteActivity = vi.fn(async (_id: number) => ({ error: null as string | null }));
  const ctx: WatchSyncContext = {
    sql: db.sql,
    gateway,
    store: memoryStore(),
    strategy: opts.strategy ?? "merge",
    upload,
    deleteActivity,
  };
  return {
    ...db,
    gateway,
    upload,
    deleteActivity,
    run: (paired?: number) => syncWorkoutWithWatch(ctx, CANDIDATE, { pairedActivityId: paired }),
    mergeOnly: () => syncWorkoutWithWatch(ctx, CANDIDATE, { mergeOnly: true }),
  };
}

describe("merge (the default): the sets go into the watch's activity", () => {
  it("pushes the sets into the recording, names it, and uploads nothing", async () => {
    const t = setup({ fit: watchFit() });
    const out = await t.run();

    expect(out).toEqual({ hevyId: "w1", status: "merged", activityId: 777 });
    expect(t.gateway.putExerciseSets).toHaveBeenCalledWith(777, expect.anything());
    expect(t.gateway.rename).toHaveBeenCalledWith(777, "Push day");
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.deleteActivity).not.toHaveBeenCalled();
  });

  it("writes the watch's heart rate and Garmin's measured calories onto the workout (#1271)", async () => {
    const t = setup({ fit: watchFit() });
    await t.run();

    const update = t.enrichmentUpdate();
    expect(update).toBeDefined();
    const [source, series, count, avg, max, , calories, hevyId] = update!.values as [string, string, number, number, number, number, number, string];
    expect(source).toBe(WATCH_HR_SOURCE);
    expect(JSON.parse(series)).toHaveLength(count);
    expect(count).toBe(360); // one value per 10 s across the hour
    expect([avg, max, calories]).toEqual([118, 162, 720]);
    expect(hevyId).toBe("w1");
  });

  it("leaves the workout's heart rate alone when the recording's FIT has none", async () => {
    const t = setup({ fit: null });
    await t.run();
    expect(t.enrichmentUpdate()).toBeUndefined();
  });
});

describe("describe: the recording keeps its own data", () => {
  it("pushes no sets and reports the workout as described", async () => {
    const t = setup({ strategy: "describe", fit: watchFit() });
    const out = await t.run();

    expect(out).toEqual({ hevyId: "w1", status: "described", activityId: 777 });
    expect(t.gateway.putExerciseSets).not.toHaveBeenCalled();
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.enrichmentUpdate()?.values[0]).toBe(WATCH_HR_SOURCE);
  });
});

describe("replace: soma's own upload takes the recording's place", () => {
  it("uploads with the watch's heart rate, then deletes the recording", async () => {
    const t = setup({ strategy: "replace", fit: watchFit() });
    const out = await t.run();

    expect(out).toEqual({ hevyId: "w1", status: "replaced", activityId: 555 });
    const [sent, exclude] = t.upload.mock.calls[0];
    expect(sent.hrPoints?.length).toBeGreaterThan(0);
    // The upload must not resolve to the recording it is replacing.
    expect(exclude).toEqual(["777"]);
    expect(t.deleteActivity).toHaveBeenCalledWith(777);
    expect(t.upload.mock.invocationCallOrder[0]).toBeLessThan(t.deleteActivity.mock.invocationCallOrder[0]);
  });

  it("⛔ never deletes the recording when its heart rate cannot be secured, and merges into it instead", async () => {
    const t = setup({ strategy: "replace", fit: null });
    const out = await t.run();

    expect(out.status).toBe("merged");
    expect(out.activityId).toBe(777);
    expect(out.reason).toBeTruthy();
    expect(t.deleteActivity).not.toHaveBeenCalled();
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.gateway.putExerciseSets).toHaveBeenCalledWith(777, expect.anything());
  });

  it("keeps the upload and says so when the recording could not be deleted", async () => {
    const t = setup({ strategy: "replace", fit: watchFit() });
    t.deleteActivity.mockResolvedValueOnce({ error: "delete activity 777 → 500" });
    const out = await t.run();

    expect(out.status).toBe("uploaded");
    expect(out.activityId).toBe(555);
    expect(out.reason).toContain("could not be deleted");
  });
});

describe("an activity another workout holds is never this workout's (#1272)", () => {
  it("does not merge into it, and the upload may not resolve to it", async () => {
    const t = setup({ claimed: ["777"] });
    const out = await t.run();

    expect(t.gateway.putExerciseSets).not.toHaveBeenCalled();
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(t.upload.mock.calls[0][1]).toEqual(["777"]);
    expect(out).toMatchObject({ status: "uploaded", activityId: 555, reason: NO_MATCH_REASON });
  });
});

describe("no watch recording", () => {
  it("uploads soma's own activity, as before", async () => {
    const t = setup({ activities: [] });
    const out = await t.run();
    expect(out).toMatchObject({ status: "uploaded", activityId: 555 });
    expect(t.upload.mock.calls[0][1]).toEqual([]);
  });

  it("the engine still words its no-match reason the way this module compares it", async () => {
    const t = setup({ activities: [], claimed: [] });
    expect((await t.run()).reason).toBe(NO_MATCH_REASON);
  });
});

describe("⛔ a workout already paired with a watch recording is never uploaded beside it", () => {
  it("merges into the paired recording", async () => {
    const t = setup();
    expect(await t.run(777)).toEqual({ hevyId: "w1", status: "merged", activityId: 777 });
  });

  it("is left as described when the overlap rules do not match the pairing", async () => {
    const t = setup({ activities: [] });
    const out = await t.run(777);
    expect(out).toMatchObject({ status: "described", activityId: 777, reason: NO_MATCH_REASON });
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("waits for the next run when Garmin could not be asked", async () => {
    const t = setup({ activities: new Error("Garmin 503") });
    const out = await t.run(777);
    expect(out.status).toBe("deferred");
    expect(out.reason).toContain("could not list Garmin activities");
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("is left as described when replace cannot secure the heart rate and the in-place merge fails too", async () => {
    const t = setup({ strategy: "replace", fit: null });
    // An implementation that throws, not mockRejectedValue: vitest 4 can fail a test on a caught rejection.
    t.gateway.putExerciseSets.mockImplementation(async () => {
      throw new Error("Garmin 500");
    });
    const out = await t.run(777);
    expect(out.status).toBe("described");
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.deleteActivity).not.toHaveBeenCalled();
  });
});

describe("merge-only, inside the grace period (#1281)", () => {
  it("merges at once when the watch activity is already on Garmin", async () => {
    const t = setup({ fit: watchFit() });
    const out = await t.mergeOnly();

    expect(out).toEqual({ hevyId: "w1", status: "merged", activityId: 777 });
    expect(t.gateway.putExerciseSets).toHaveBeenCalledWith(777, expect.anything());
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("⛔ waits, and writes and uploads nothing, when Garmin has no watch activity yet", async () => {
    const t = setup({ activities: [] });
    const out = await t.mergeOnly();

    expect(out).toEqual({ hevyId: "w1", status: "deferred", waitingForWatch: true, reason: NO_MATCH_REASON });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.gateway.putExerciseSets).not.toHaveBeenCalled();
    expect(t.gateway.rename).not.toHaveBeenCalled();
    expect(t.enrichmentUpdate()).toBeUndefined();
  });

  it("waits, with Garmin's error as the reason, when Garmin could not be asked", async () => {
    const t = setup({ activities: new Error("HTTP 503") });
    const out = await t.mergeOnly();

    expect(out.status).toBe("deferred");
    expect(out.waitingForWatch).toBe(true);
    expect(out.reason).toContain("HTTP 503");
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("goes ahead with replace now, as the engine does, since the recording is there", async () => {
    const t = setup({ strategy: "replace", fit: watchFit() });
    const out = await t.mergeOnly();

    expect(out.status).toBe("replaced");
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(t.deleteActivity).toHaveBeenCalledWith(777);
  });

  it("describes the recording at once under describe", async () => {
    const t = setup({ strategy: "describe" });
    const out = await t.mergeOnly();

    expect(out.status).toBe("described");
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("⛔ waits, and uploads nothing, when the merge into the matched recording failed", async () => {
    const t = setup({ fit: watchFit() });
    t.gateway.putExerciseSets.mockRejectedValue(new Error("HTTP 502"));
    const out = await t.mergeOnly();

    expect(out.status).toBe("deferred");
    expect(out.waitingForWatch).toBe(true);
    expect(out.reason).toContain("HTTP 502");
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("⛔ waits under replace when the heart rate cannot be secured and the merge in place fails", async () => {
    const t = setup({ strategy: "replace", fit: null });
    t.gateway.putExerciseSets.mockRejectedValue(new Error("HTTP 502"));
    const out = await t.mergeOnly();

    expect(out.status).toBe("deferred");
    expect(out.waitingForWatch).toBe(true);
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.deleteActivity).not.toHaveBeenCalled();
  });

  it("⛔ waits when Garmin dropped the exercise names, where the engine would upload a named one", async () => {
    vi.useFakeTimers();
    try {
      const t = setup({ activities: [{ ...WATCH, manufacturer: "DEVELOPMENT" }] });
      const pending = t.mergeOnly();
      await vi.runAllTimersAsync();
      const out = await pending;

      expect(out.status).toBe("deferred");
      expect(out.reason).toContain("dropped the exercise names");
      expect(t.upload).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an ordinary pass with no recording still uploads, as before", async () => {
    const t = setup({ activities: [] });
    const out = await t.run();

    expect(out.status).toBe("uploaded");
    expect(t.upload).toHaveBeenCalledTimes(1);
  });
});

describe("a merge into the matched recording that failed, after the grace period", () => {
  it("⛔ adopts the recording as described, as the engine's sync does, and uploads nothing beside it", async () => {
    const t = setup({ fit: watchFit() });
    t.gateway.putExerciseSets.mockRejectedValue(new Error("HTTP 502"));
    const out = await t.run();

    expect(out.status).toBe("described");
    expect(out.activityId).toBe(777);
    expect(out.reason).toContain("HTTP 502");
    expect(t.upload).not.toHaveBeenCalled();
  });

  it("uploads a named activity beside soma's own upload when Garmin dropped the exercise names, as the engine does", async () => {
    vi.useFakeTimers();
    try {
      const t = setup({ activities: [{ ...WATCH, manufacturer: "DEVELOPMENT" }] });
      const pending = t.run();
      await vi.runAllTimersAsync();
      const out = await pending;

      expect(out.status).toBe("uploaded");
      expect(t.upload).toHaveBeenCalledTimes(1);
      expect(t.upload.mock.calls[0][1]).toEqual(["777"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uploads beside the recording and keeps it when replace cannot secure the heart rate and the merge in place fails, as the engine does", async () => {
    const t = setup({ strategy: "replace", fit: null });
    t.gateway.putExerciseSets.mockRejectedValue(new Error("HTTP 502"));
    const out = await t.run();

    expect(out.status).toBe("uploaded");
    expect(t.upload.mock.calls[0][1]).toEqual(["777"]);
    expect(t.deleteActivity).not.toHaveBeenCalled();
  });
});
