/**
 * The upload step with a watch in the picture (#1267): which workouts it offers to the watch path,
 * which ones wait, and what each result writes to the ledger.
 */
import { describe, it, expect, vi } from "vitest";
import type { CandidateActivity, GarminGateway } from "hevy2garmin";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";

const uploadFit = vi.fn(async (..._a: unknown[]) => ({ activityId: 555 }));
vi.mock("hevy2garmin", async (importOriginal) => {
  const real = await importOriginal<typeof import("hevy2garmin")>();
  return { ...real, uploadFit: (...a: unknown[]) => uploadFit(...a), renameActivity: vi.fn() };
});
vi.mock("./hevy-match", () => ({ populateGarminIds: vi.fn(async () => ({ matched: 0, cleared: 0 })) }));
vi.mock("./athlete-profile", () => ({
  getAthleteProfile: vi.fn(async () => ({ weightKg: 80, birthYear: 1990, vo2max: 50 })),
}));

import { ledgerStatusFor, uploadEnrichedToGarmin } from "./hevy-upload";

const NOW = Date.now();
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60000).toISOString();
const garminTime = (minutesAgo: number) => iso(minutesAgo).replace("T", " ").slice(0, 19);
const exercises = [{ title: "Bench Press (Barbell)", sets: [{ type: "normal", reps: 8, weight_kg: 70 }] }];

/** A workout row as the candidate queries return it. */
const row = (id: string, startedMinAgo: number, extra: Record<string, unknown> = {}) => ({
  hevy_id: id,
  hevy_title: `Workout ${id}`,
  raw_json: { title: `Workout ${id}`, start_time: iso(startedMinAgo), end_time: iso(startedMinAgo - 60), exercises },
  hr_samples: [],
  hr_source: "daily",
  workout_date: iso(startedMinAgo).slice(0, 10),
  raw_load: null,
  ...extra,
});

/** The watch's recording of p1, which started 180 minutes ago. */
const WATCH: CandidateActivity = {
  activityId: 777,
  duration: 3600,
  startTimeGMT: garminTime(178),
  activityType: { typeKey: "strength_training" },
  manufacturer: "GARMIN",
};

function fakeDb() {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    calls.push({ text, values });
    if (text.includes("JOIN garmin_activity_raw g")) return [row("p1", 180, { garmin_activity_id: 777 })];
    if (text.includes("WHERE we.status = 'enriched'")) return [row("n1", 90), row("o1", 400)];
    if (text.includes("FROM sync_rules")) return [{ garmin: { enabled: true } }];
    return [];
  }) as unknown as QueryFn;
  const ledger = () =>
    calls
      .filter((c) => c.text.includes("INSERT INTO activity_sync_log"))
      .map((c) => ({ hevyId: c.values[0], destinationId: c.values[2], status: c.values[4] }));
  return { sql, calls, ledger };
}

function fakeGateway() {
  return {
    findExistingActivity: vi.fn(async () => null as number | null),
    upload: vi.fn(async () => ({ uploadId: 1, activityId: 555 as number | null })),
    rename: vi.fn(async () => {}),
    describe: vi.fn(async () => {}),
    activitiesByDate: vi.fn(async (): Promise<CandidateActivity[]> => [WATCH]),
    exerciseSets: vi.fn(async () => ({ exerciseSets: [] })),
    putExerciseSets: vi.fn(async () => {}),
    deleteActivity: vi.fn(async () => {}),
    activityFit: vi.fn(async () => null),
    activity: vi.fn(async () => null as CandidateActivity | null),
  } satisfies GarminGateway;
}

describe("uploadEnrichedToGarmin with a watch recording", () => {
  it("merges the paired workout, holds the new one, uploads the old one, and logs each", async () => {
    const db = fakeDb();
    const gateway = fakeGateway();
    const out = await uploadEnrichedToGarmin(db.sql, {} as GarminClient, { dryRun: false, gateway, now: new Date(NOW) });

    expect(out.outcomes.map((o) => [o.hevyId, o.status, o.activityId ?? null])).toEqual([
      ["p1", "merged", 777],
      ["n1", "deferred", null],
      ["o1", "uploaded", 555],
    ]);
    expect(out.outcomes[1].reason).toContain("120 min");
    expect(gateway.putExerciseSets).toHaveBeenCalledWith(777, expect.anything());
    expect(uploadFit).toHaveBeenCalledTimes(1);
    expect(db.ledger()).toEqual([
      { hevyId: "p1", destinationId: "777", status: "sent" },
      { hevyId: "o1", destinationId: "555", status: "sent" },
    ]);
    expect(out).toMatchObject({ candidates: 2, onWatch: 1, uploaded: 1 });
  });

  it("a manual run does not hold the new workout back (#1268)", async () => {
    const db = fakeDb();
    const out = await uploadEnrichedToGarmin(db.sql, {} as GarminClient, {
      dryRun: false,
      gateway: fakeGateway(),
      now: new Date(NOW),
      waitForWatch: false,
    });
    expect(out.outcomes.find((o) => o.hevyId === "n1")?.status).toBe("uploaded");
  });

  it("a dry run touches neither Garmin nor the ledger", async () => {
    const db = fakeDb();
    const gateway = fakeGateway();
    const out = await uploadEnrichedToGarmin(db.sql, {} as GarminClient, { dryRun: true, gateway, now: new Date(NOW) });

    expect(out.outcomes).toEqual([]);
    expect(out).toMatchObject({ candidates: 2, onWatch: 1 });
    expect(gateway.activitiesByDate).not.toHaveBeenCalled();
    expect(db.ledger()).toEqual([]);
  });
});

describe("ledgerStatusFor", () => {
  it("records soma's own writes as sent, a recording it only named as external, and nothing else", () => {
    expect(["uploaded", "merged", "replaced"].map((s) => ledgerStatusFor(s as never))).toEqual(["sent", "sent", "sent"]);
    expect(ledgerStatusFor("described")).toBe("external");
    expect(["deferred", "error", "rejected"].map((s) => ledgerStatusFor(s as never))).toEqual([null, null, null]);
  });
});
