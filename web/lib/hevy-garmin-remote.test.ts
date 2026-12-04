/**
 * The queue's two Garmin actions (#1279), run through hevy2garmin's real `resendIntoActivity` and
 * the engine's merge rules, over a fake Garmin and a database that answers by statement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GarminClient } from "garmin-auth";
import type { GarminGateway } from "hevy2garmin";
import type { QueryFn } from "./db";
import type { GarminSyncSettings } from "./gym-watch";
import { reconcileWorkout, resendWorkout, type RemoteDeps } from "./hevy-garmin-remote";
import { resetSourceVersionColumn } from "./sync-log-version";

const ACTIVITY = 4242;
const ctx = { startDate: null, graceMinutes: 120, now: new Date("2026-12-04T12:00:00Z") };
const NAMED = { exerciseSets: [{ setType: "ACTIVE", exercises: [{ category: "BENCH_PRESS" }] }] };
const UNNAMED = { exerciseSets: [{ setType: "ACTIVE", exercises: [{ category: "UNKNOWN" }] }] };

const WORKOUT = {
  title: "Push (edited)",
  start_time: "2026-12-01T16:00:00Z",
  end_time: "2026-12-01T17:00:00Z",
  updated_at: "2026-12-02T08:00:00Z",
  exercises: [
    {
      title: "Bench Press",
      sets: [
        { type: "normal", weight_kg: 80, reps: 5 },
        { type: "normal", weight_kg: 80, reps: 4 },
      ],
    },
  ],
};

function listed(over: Record<string, unknown> = {}) {
  return {
    activityId: ACTIVITY,
    activityName: "Strength",
    startTimeGMT: "2026-12-01 16:00:00",
    duration: 3600,
    activityType: { typeKey: "strength_training" },
    manufacturer: "GARMIN",
    ...over,
  };
}

function fakeGateway() {
  return {
    findExistingActivity: vi.fn(async (_start: string, _exclude?: Array<number | string> | null) => null as number | null),
    upload: vi.fn(async () => ({ uploadId: 1, activityId: 1 })),
    rename: vi.fn(async (_id: number, _name: string) => {}),
    describe: vi.fn(async (_id: number, _text: string) => {}),
    activitiesByDate: vi.fn(async (_from: string, _to: string) => [listed()] as unknown[]),
    exerciseSets: vi.fn(async (_id: number) => NAMED as Record<string, unknown>),
    putExerciseSets: vi.fn(async (_id: number, _payload: unknown) => {}),
    deleteActivity: vi.fn(async (_id: number) => {}),
    activityFit: vi.fn(async (_id: number) => null),
    activity: vi.fn(async (_id: number) => ({ activityId: ACTIVITY, startTimeGMT: "2026-12-01T16:00:00.0" }) as unknown),
  };
}

interface DbState {
  latest: string | null;
  latestActivity?: string | null;
  latestVersion?: string | null;
  enrichment?: string;
  pairing?: string | null;
  claimed?: string[];
  raced?: boolean;
}

function fakeDb(state: DbState) {
  const writes: Array<{ text: string; values: unknown[] }> = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("FROM workout_enrichment we") && text.includes("JOIN hevy_raw_data")) {
      return [{ status: state.enrichment ?? "uploaded", garmin_activity_id: state.pairing ?? null, workout_date: "2026-12-01", raw: WORKOUT }];
    }
    if (text.trim().startsWith("SELECT l.status, l.destination_id")) {
      return state.latest
        ? [{ status: state.latest, destination_id: state.latestActivity ?? null, source_version: state.latestVersion ?? null }]
        : [];
    }
    if (text.includes("information_schema.columns")) return [{ found: 1 }];
    if (text.includes("UNION")) return (state.claimed ?? []).map((id) => ({ id }));
    if (text.includes("FROM custom_mappings")) return [];
    if (text.includes("INSERT INTO activity_sync_log")) {
      writes.push({ text, values });
      return state.raced ? [] : [{ id: 1 }];
    }
    if (text.includes("UPDATE")) writes.push({ text, values });
    return [];
  }) as QueryFn;
  return { sql, writes };
}

const SETTINGS = { strategy: "merge", graceMinutes: 120, timing: {}, photos: false, startDate: null } as unknown as GarminSyncSettings;

let gw: ReturnType<typeof fakeGateway>;
let client: ReturnType<typeof vi.fn>;
let describeStep: ReturnType<typeof vi.fn>;
let photos: ReturnType<typeof vi.fn>;

function deps(over: Partial<RemoteDeps> = {}): RemoteDeps {
  return {
    client: client as unknown as RemoteDeps["client"],
    gateway: () => gw as unknown as GarminGateway,
    store: {},
    settings: SETTINGS,
    describe: describeStep as unknown as RemoteDeps["describe"],
    photos: photos as unknown as RemoteDeps["photos"],
    ...over,
  };
}

beforeEach(() => {
  resetSourceVersionColumn();
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  gw = fakeGateway();
  client = vi.fn(async () => ({}) as GarminClient);
  describeStep = vi.fn(async () => true);
  photos = vi.fn(async () => null);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Run an action, letting the engine's read-back wait pass without sleeping. */
async function run<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(10_000);
  return p;
}

const EDITED: DbState = { latest: "sent", latestActivity: String(ACTIVITY), latestVersion: "2026-12-01T17:05:00Z", pairing: String(ACTIVITY) };

describe("sending a workout again", () => {
  it("pushes the current sets into the recorded activity, records the new version and writes soma's description", async () => {
    const db = fakeDb(EDITED);
    const r = await run(resendWorkout(db.sql, "h-1", ctx, deps()));

    expect(r).toEqual({ ok: true, state: "on_garmin", message: "sent again, 2 sets" });
    expect(gw.activity).toHaveBeenCalledWith(ACTIVITY);
    expect(gw.putExerciseSets.mock.calls[0][0]).toBe(ACTIVITY);
    expect(gw.rename).toHaveBeenCalledWith(ACTIVITY, "Push (edited)");
    // soma's own description, not the engine's.
    expect(gw.describe).not.toHaveBeenCalled();
    expect(describeStep).toHaveBeenCalledWith(expect.anything(), "h-1", ACTIVITY);
    // Never a second activity.
    expect(gw.upload).not.toHaveBeenCalled();
    expect(gw.findExistingActivity).not.toHaveBeenCalled();
    expect(gw.deleteActivity).not.toHaveBeenCalled();

    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].text).toContain("source_version");
    expect(db.writes[0].values).toEqual(["h-1", String(ACTIVITY), "sent", "2026-12-02T08:00:00Z", "h-1", "sent"]);
  });

  it("keeps the watch's own sets under the describe strategy, and the row it had", async () => {
    const db = fakeDb({ ...EDITED, latest: "external" });
    const settings = { ...SETTINGS, strategy: "describe" } as GarminSyncSettings;
    const r = await run(resendWorkout(db.sql, "h-1", ctx, deps({ settings })));

    expect(r).toEqual({ ok: true, state: "named", message: "renamed on Garmin, the watch kept its own sets" });
    expect(gw.putExerciseSets).not.toHaveBeenCalled();
    expect(gw.rename).toHaveBeenCalledOnce();
    expect(db.writes[0].values).toEqual(["h-1", String(ACTIVITY), "external", "2026-12-02T08:00:00Z", "h-1", "external"]);
  });

  it("adds the photos the activity is missing when photo sync is on", async () => {
    const db = fakeDb(EDITED);
    const settings = { ...SETTINGS, photos: true } as GarminSyncSettings;
    await run(resendWorkout(db.sql, "h-1", ctx, deps({ settings })));
    expect(photos).toHaveBeenCalledWith(expect.anything(), "h-1", WORKOUT, { status: "merged", activityId: ACTIVITY });
  });

  it("stops when Garmin no longer has the activity, with nothing written anywhere", async () => {
    gw.activity.mockResolvedValue(null);
    const db = fakeDb(EDITED);
    const r = await run(resendWorkout(db.sql, "h-1", ctx, deps()));

    expect(r).toMatchObject({ ok: false, status: 409, error: expect.stringContaining(`no longer has activity ${ACTIVITY}`) });
    expect(gw.putExerciseSets).not.toHaveBeenCalled();
    expect(gw.upload).not.toHaveBeenCalled();
    expect(db.writes).toHaveLength(0);
    expect(describeStep).not.toHaveBeenCalled();
  });

  it("reports a push Garmin undid, and records nothing", async () => {
    // soma's own upload is read back after the push; this one lost its exercise names.
    gw.activitiesByDate.mockResolvedValue([listed({ manufacturer: "DEVELOPMENT" })]);
    gw.exerciseSets.mockResolvedValueOnce(NAMED).mockResolvedValue(UNNAMED);
    const db = fakeDb(EDITED);
    const r = await run(resendWorkout(db.sql, "h-1", ctx, deps()));

    expect(r).toMatchObject({ ok: false, status: 502, error: expect.stringContaining("previous sets were put back") });
    expect(gw.upload).not.toHaveBeenCalled();
    expect(db.writes).toHaveLength(0);
  });

  it("refuses a workout that is not on Garmin, before signing in to Garmin", async () => {
    const db = fakeDb({ latest: null, enrichment: "enriched" });
    const r = await resendWorkout(db.sql, "h-1", ctx, deps());
    expect(r).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("Not possible") });
    expect(client).not.toHaveBeenCalled();
  });

  it("refuses a workout whose row has no activity to send into", async () => {
    const db = fakeDb({ ...EDITED, latestActivity: null });
    const r = await resendWorkout(db.sql, "h-1", ctx, deps());
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(client).not.toHaveBeenCalled();
  });
});

describe("looking for a refused workout on Garmin", () => {
  const STUCK: DbState = { latest: "rejected", enrichment: "enriched", claimed: ["9999"] };

  it("pairs the workout with the activity at its start time and puts it back in the queue", async () => {
    gw.findExistingActivity.mockResolvedValue(ACTIVITY);
    const db = fakeDb(STUCK);
    const r = await reconcileWorkout(db.sql, "h-1", ctx, deps());

    expect(r).toEqual({ ok: true, state: "matched", message: `found on Garmin as activity ${ACTIVITY}` });
    // An activity another workout holds is never this one's.
    expect(gw.findExistingActivity).toHaveBeenCalledWith("2026-12-01T16:00:00Z", ["9999"]);
    expect(db.writes[0].values).toEqual(["h-1", String(ACTIVITY), "unsynced", "h-1", "rejected"]);
    expect(db.writes[1].text).toContain("UPDATE workout_enrichment");
    expect(db.writes[1].values).toEqual([ACTIVITY, "h-1"]);
    // A read only.
    expect(gw.upload).not.toHaveBeenCalled();
    expect(gw.putExerciseSets).not.toHaveBeenCalled();
    expect(gw.rename).not.toHaveBeenCalled();
  });

  it("changes nothing when Garmin has no activity at that time", async () => {
    const db = fakeDb(STUCK);
    const r = await reconcileWorkout(db.sql, "h-1", ctx, deps());
    expect(r).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("no activity") });
    expect(db.writes).toHaveLength(0);
  });

  it("leaves the pairing alone when the workout changed meanwhile", async () => {
    gw.findExistingActivity.mockResolvedValue(ACTIVITY);
    const db = fakeDb({ ...STUCK, raced: true });
    expect(await reconcileWorkout(db.sql, "h-1", ctx, deps())).toMatchObject({ ok: false, status: 409 });
    expect(db.writes.some((w) => w.text.includes("UPDATE"))).toBe(false);
  });

  it("is not offered for a workout already on Garmin", async () => {
    const db = fakeDb(EDITED);
    expect(await reconcileWorkout(db.sql, "h-1", ctx, deps())).toMatchObject({ ok: false, status: 409 });
    expect(client).not.toHaveBeenCalled();
  });
});
