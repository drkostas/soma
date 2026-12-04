/**
 * Every route that writes workouts or activities to Garmin takes the sync lock (#1281). While
 * another run holds it, each answers 409 with the same words and does none of its work, and a
 * route that only writes soma's own records does not wait for it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  sql: vi.fn(),
  locked: { busy: false, calls: 0 },
  upload: vi.fn(),
  resend: vi.fn(),
  reconcile: vi.fn(),
  queueAction: vi.fn(),
  deleteDup: vi.fn(),
  pushPlan: vi.fn(),
  enrichRuns: vi.fn(),
  createPlan: vi.fn(),
  dropPlan: vi.fn(),
  syncRoutines: vi.fn(),
  routineAction: vi.fn(),
  pushedAhead: 2,
}));

vi.mock("@/lib/db", () => ({ getDb: () => h.sql }));
vi.mock("garmin-auth", () => ({
  GarminAuth: class {
    async client() {
      return {};
    }
  },
  DBTokenStore: class {},
}));
vi.mock("@/lib/sync-lock", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/sync-lock")>();
  return {
    ...real,
    withGarminSyncLock: async (_sql: unknown, fn: () => Promise<unknown>) => {
      h.locked.calls++;
      if (h.locked.busy) return { ran: false, value: null };
      return { ran: true, value: await fn() };
    },
  };
});
vi.mock("@/lib/hevy-upload", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/hevy-upload")>();
  return { ...real, uploadEnrichedToGarmin: h.upload };
});
vi.mock("@/lib/hevy-garmin-remote", () => ({ resendWorkout: h.resend, reconcileWorkout: h.reconcile }));
vi.mock("@/lib/gym-watch", () => ({
  getGarminSyncSettings: async () => ({ startDate: null, graceMinutes: 120, strategy: "merge" }),
}));
vi.mock("@/lib/hevy-garmin-queue", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/hevy-garmin-queue")>();
  return { ...real, applyQueueAction: h.queueAction };
});
vi.mock("@/lib/duplicate-delete", () => ({ deleteDuplicateActivity: h.deleteDup }));
vi.mock("@/lib/garmin-workout-builder", () => ({ pushPlanToGarmin: h.pushPlan }));
vi.mock("@/lib/live-plan", () => ({
  getLivePlan: async () => ({ plan: { id: 7 }, engagement: { state: "live" } }),
  getPlanLifecycle: async () => ({ current: { id: 7, state: "live", pushedAhead: h.pushedAhead } }),
}));
vi.mock("@/lib/plan-admin", () => ({ createPlan: h.createPlan, dropPlan: h.dropPlan, regenerateWorkoutSteps: vi.fn() }));
vi.mock("@/lib/request-tz", () => ({ todayForRequest: async () => "2026-12-04" }));
vi.mock("@/lib/hevy-routines-garmin", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/hevy-routines-garmin")>();
  return { ...real, syncEveryRoutine: h.syncRoutines, routineAction: h.routineAction };
});
vi.mock("@/lib/garmin-run-enrich", () => ({ enrichGarminRunActivities: h.enrichRuns }));

import { SYNC_BUSY_MESSAGE } from "@/lib/sync-lock";
import { GET as uploadGET } from "./cron/hevy-upload/route";
import { GET as planPushGET } from "./cron/plan-push/route";
import { GET as enrichGET } from "./cron/garmin-enrich/route";
import { POST as workoutPOST } from "./connections/hevy-garmin/[hevyId]/route";
import { POST as resolvePOST } from "./duplicates/resolve/route";
import { POST as adminPlanPOST } from "./admin/plan/route";
import { POST as trainingPlanPOST } from "./training/plan/route";
import { POST as routinesPOST } from "./connections/hevy-garmin/routines/route";
import { POST as routinePOST } from "./connections/hevy-garmin/routines/[hevyId]/route";

const workout = (action: string) =>
  workoutPOST(
    new Request("http://x/api/connections/hevy-garmin/h1", { method: "POST", body: JSON.stringify({ action }) }) as never,
    { params: Promise.resolve({ hevyId: "h1" }) },
  );
const resolve = () =>
  resolvePOST(
    new Request("http://x/api/duplicates/resolve", {
      method: "POST",
      body: JSON.stringify({ survivorId: 1, deleteId: 2, mergedFields: { activityName: "Run" } }),
    }),
  );

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const createWithPush = (push: boolean) =>
  adminPlanPOST(new Request("http://x/api/admin/plan", post({ action: "create", raceDate: "2027-03-07", push })));
const dropPlanNow = () => trainingPlanPOST(new Request("http://x/api/training/plan", post({ action: "drop" })));
const syncAllRoutines = () =>
  routinesPOST(new Request("http://x/api/connections/hevy-garmin/routines", post({ action: "sync_all" })) as never);
const routine = (body: unknown) =>
  routinePOST(new Request("http://x/api/connections/hevy-garmin/routines/r1", post(body)) as never, {
    params: Promise.resolve({ hevyId: "r1" }),
  });

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://test@localhost/test");
  vi.stubEnv("CRON_SECRET", "");
  h.locked.busy = false;
  h.locked.calls = 0;
  for (const f of [h.sql, h.upload, h.resend, h.reconcile, h.queueAction, h.deleteDup, h.pushPlan, h.enrichRuns, h.createPlan, h.dropPlan, h.syncRoutines, h.routineAction]) f.mockReset();
  h.pushedAhead = 2;
  h.createPlan.mockResolvedValue({ planId: 8, pushed: 3 });
  h.dropPlan.mockResolvedValue({ planId: 7, removed: 2, failed: 0 });
  h.syncRoutines.mockResolvedValue({ ok: true, message: "sent", results: [] });
  h.routineAction.mockResolvedValue({ ok: true, message: "done" });
  h.sql.mockResolvedValue([{ raw_json: { activityName: "Old" } }]);
  h.upload.mockResolvedValue({ candidates: 0, outcomes: [] });
  h.resend.mockResolvedValue({ ok: true, state: "sent" });
  h.reconcile.mockResolvedValue({ ok: true, state: "sent" });
  h.queueAction.mockResolvedValue({ ok: true, state: "skipped" });
  h.deleteDup.mockResolvedValue({ garminDeleted: true });
  h.pushPlan.mockResolvedValue({ pushed: 1, failed: 0 });
  h.enrichRuns.mockResolvedValue({ enriched: 1 });
});

describe("while another run holds the sync lock", () => {
  beforeEach(() => {
    h.locked.busy = true;
  });

  it.each([
    ["the live manual upload", () => uploadGET(new Request("http://x/api/cron/hevy-upload?live=1")), () => h.upload],
    ["the plan push", () => planPushGET(new Request("http://x/api/cron/plan-push")), () => h.pushPlan],
    ["the run enrichment", () => enrichGET(new Request("http://x/api/cron/garmin-enrich")), () => h.enrichRuns],
    ["a resend", () => workout("resend"), () => h.resend],
    ["a reconcile", () => workout("reconcile"), () => h.reconcile],
    ["a duplicate's removal", () => resolve(), () => h.deleteDup],
    ["a plan created with a push", () => createWithPush(true), () => h.createPlan],
    ["a plan dropped with workouts on Garmin", () => dropPlanNow(), () => h.dropPlan],
    ["sending every routine", () => syncAllRoutines(), () => h.syncRoutines],
    ["sending one routine", () => routine({ action: "sync" }), () => h.routineAction],
    ["removing a routine", () => routine({ action: "remove" }), () => h.routineAction],
    ["booking a routine on a day", () => routine({ action: "schedule", date: "2026-12-08" }), () => h.routineAction],
  ])("%s answers 409 and does nothing", async (_name, call, work) => {
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(SYNC_BUSY_MESSAGE);
    expect(work()).not.toHaveBeenCalled();
  });

  it("a duplicate's removal changes no row either", async () => {
    await resolve();
    expect(h.sql).not.toHaveBeenCalled();
  });

  it("a plan created without a push, and a drop with nothing on Garmin, do not need the lock", async () => {
    expect((await createWithPush(false)).status).toBe(200);
    h.pushedAhead = 0;
    expect((await dropPlanNow()).status).toBe(200);
    expect(h.createPlan).toHaveBeenCalledTimes(1);
    expect(h.dropPlan).toHaveBeenCalledTimes(1);
    expect(h.locked.calls).toBe(0);
  });

  it("a dry-run upload and a ledger-only action do not need the lock", async () => {
    expect((await uploadGET(new Request("http://x/api/cron/hevy-upload"))).status).toBe(200);
    expect((await workout("skip")).status).toBe(200);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.queueAction).toHaveBeenCalledTimes(1);
    expect(h.locked.calls).toBe(0);
  });
});

describe("with the lock free", () => {
  it("each Garmin-writing route does its work under the lock", async () => {
    expect((await uploadGET(new Request("http://x/api/cron/hevy-upload?live=1"))).status).toBe(200);
    expect((await planPushGET(new Request("http://x/api/cron/plan-push"))).status).toBe(200);
    expect((await enrichGET(new Request("http://x/api/cron/garmin-enrich"))).status).toBe(200);
    expect((await workout("resend")).status).toBe(200);
    expect((await workout("reconcile")).status).toBe(200);
    expect((await resolve()).status).toBe(200);
    expect((await createWithPush(true)).status).toBe(200);
    expect((await dropPlanNow()).status).toBe(200);
    expect((await syncAllRoutines()).status).toBe(200);
    expect((await routine({ action: "remove" })).status).toBe(200);
    expect(h.locked.calls).toBe(10);
    for (const f of [h.createPlan, h.dropPlan, h.syncRoutines, h.routineAction]) expect(f).toHaveBeenCalledTimes(1);
    expect(h.upload).toHaveBeenCalledWith(h.sql, {}, { dryRun: false, waitForWatch: false });
    for (const f of [h.pushPlan, h.enrichRuns, h.resend, h.reconcile, h.deleteDup]) expect(f).toHaveBeenCalledTimes(1);
  });
});
