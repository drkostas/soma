/**
 * What the user's settings add to the upload (#1278): the time zone, the set timing and the
 * exercise mappings in the FIT and in a merge, and the workout's photos once it is on Garmin.
 */
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import type { CandidateActivity, GarminGateway } from "hevy2garmin";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";

const fitCalls: Array<{ opts: Record<string, unknown> }> = [];
const mergeCalls: Array<Record<string, unknown>> = [];
const uploadFit = vi.fn(async (..._a: unknown[]) => ({ activityId: 555 }));
vi.mock("hevy2garmin", async (importOriginal) => {
  const real = await importOriginal<typeof import("hevy2garmin")>();
  return {
    ...real,
    generateFit: (w: unknown, hr: unknown, opts: Record<string, unknown>) => {
      fitCalls.push({ opts });
      return real.generateFit(w as never, hr as never, opts as never);
    },
    mergeIntoWatchActivity: (gw: unknown, w: unknown, opts: Record<string, unknown>, deps: unknown) => {
      mergeCalls.push(opts);
      return real.mergeIntoWatchActivity(gw as never, w as never, opts as never, deps as never);
    },
    uploadFit: (...a: unknown[]) => uploadFit(...a),
    renameActivity: vi.fn(),
  };
});
const putWorkoutPhotos = vi.fn(async (..._a: unknown[]) => ({ uploaded: 1, skipped: 0 }));
vi.mock("./hevy-photos", () => ({ putWorkoutPhotos: (...a: unknown[]) => putWorkoutPhotos(...a) }));
vi.mock("./hevy-match", () => ({ populateGarminIds: vi.fn(async () => ({ matched: 0, cleared: 0 })) }));
vi.mock("./athlete-profile", () => ({
  getAthleteProfile: vi.fn(async () => ({ weightKg: 80, birthYear: 1990, vo2max: 50 })),
}));

import { processWorkout, uploadEnrichedToGarmin, type UploadCandidate } from "./hevy-upload";

const ZONE = "America/Denver";
beforeAll(() => {
  vi.stubEnv("SOMA_TZ", ZONE);
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const NOW = Date.now();
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60000).toISOString();
const MAPPED = "Zorbing Machine Press";
const exercises = [{ title: MAPPED, sets: [{ type: "normal", reps: 8, weight_kg: 70 }] }];

function fakeDb(garmin: Record<string, unknown>): QueryFn {
  return (async (strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (text.includes("WHERE we.status = 'enriched'")) {
      return [
        {
          hevy_id: "o1",
          hevy_title: "Old",
          raw_json: { title: "Old", start_time: iso(400), end_time: iso(340), exercises },
          hr_samples: [],
          hr_source: "daily",
          workout_date: iso(400).slice(0, 10),
          raw_load: null,
        },
      ];
    }
    if (text.includes("FROM sync_rules")) return [{ garmin }];
    if (text.includes("FROM custom_mappings")) return [{ hevy_name: MAPPED, category: 24, subcategory: 0 }];
    return [];
  }) as unknown as QueryFn;
}

function fakeGateway(): GarminGateway {
  return {
    findExistingActivity: vi.fn(async () => null),
    upload: vi.fn(async () => ({ uploadId: 1, activityId: 555 })),
    rename: vi.fn(async () => {}),
    describe: vi.fn(async () => {}),
    activitiesByDate: vi.fn(async (): Promise<CandidateActivity[]> => []),
    exerciseSets: vi.fn(async () => ({ exerciseSets: [] })),
    putExerciseSets: vi.fn(async () => {}),
    deleteActivity: vi.fn(async () => {}),
  };
}

const candidate: UploadCandidate = {
  hevyId: "h-1",
  hevyTitle: "Push",
  workout: { title: "Push", start_time: "2026-09-30T16:00:00+00:00", end_time: "2026-09-30T17:00:00+00:00", exercises },
  hrSamples: [],
  hrSource: "none",
  workoutDate: "2026-09-30",
  strengthLoad: null,
};

describe("processWorkout with the user's settings (#1278)", () => {
  it("stamps the athlete's time zone, and passes the timing and the mappings to the FIT", async () => {
    fitCalls.length = 0;
    const out = await processWorkout({} as GarminClient, candidate, undefined, null, {
      custom: { [MAPPED]: [24, 0] },
      timing: { workingSetS: 55, restSetsS: 90 },
    });
    expect(out.status).toBe("uploaded");
    const opts = fitCalls[0].opts as { profile: Record<string, unknown>; custom?: unknown };
    expect(opts.profile).toMatchObject({ timezone: ZONE, workingSetS: 55, restSetsS: 90 });
    expect(opts.custom).toEqual({ [MAPPED]: [24, 0] });
  });

  it("without settings the FIT keeps the engine's defaults and has no custom table", async () => {
    fitCalls.length = 0;
    await processWorkout({} as GarminClient, candidate);
    const opts = fitCalls[0].opts as { profile: Record<string, unknown>; custom?: unknown };
    expect(opts.profile).toEqual({ timezone: ZONE });
    expect(opts).not.toHaveProperty("custom");
  });
});

describe("uploadEnrichedToGarmin with the rule's settings", () => {
  it("passes the saved timing and the mappings to the merge and the FIT, then puts the photos up", async () => {
    fitCalls.length = 0;
    mergeCalls.length = 0;
    putWorkoutPhotos.mockClear();
    const sql = fakeDb({ set_timing: { working_set_seconds: 50 } });
    const out = await uploadEnrichedToGarmin(sql, {} as GarminClient, { dryRun: false, gateway: fakeGateway(), now: new Date(NOW) });

    expect(out.outcomes.map((o) => [o.hevyId, o.status, o.activityId])).toEqual([["o1", "uploaded", 555]]);
    expect(mergeCalls[0]).toMatchObject({ customMappings: { [MAPPED]: [24, 0] }, timing: { workingSetS: 50 } });
    expect(fitCalls[0].opts).toMatchObject({ profile: { workingSetS: 50 }, custom: { [MAPPED]: [24, 0] } });
    expect(putWorkoutPhotos).toHaveBeenCalledTimes(1);
    expect(putWorkoutPhotos.mock.calls[0][2]).toMatchObject({ hevyId: "o1" });
    expect(putWorkoutPhotos.mock.calls[0][3]).toMatchObject({ status: "uploaded", activityId: 555 });
    expect(out.outcomes[0].photos).toEqual({ uploaded: 1, skipped: 0 });
  });

  it("with photos off, no photo is put up", async () => {
    putWorkoutPhotos.mockClear();
    const out = await uploadEnrichedToGarmin(fakeDb({ photos: false }), {} as GarminClient, {
      dryRun: false,
      gateway: fakeGateway(),
      now: new Date(NOW),
    });
    expect(out.outcomes[0].status).toBe("uploaded");
    expect(putWorkoutPhotos).not.toHaveBeenCalled();
    expect(out.outcomes[0]).not.toHaveProperty("photos");
  });
});
