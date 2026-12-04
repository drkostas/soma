/**
 * Hevy routines on Garmin (#1280): soma's store over its two tables, the list and its states, and
 * each action, run through hevy2garmin's real routine engine with Garmin faked and the tables in
 * memory.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GarminClient } from "garmin-auth";
import type { HevyRoutine, RoutineGateway } from "hevy2garmin";
import type { QueryFn } from "./db";
import {
  listRoutines,
  parseRoutineAction,
  resetRoutineTables,
  routineAction,
  routineState,
  syncEveryRoutine,
  type RoutineDeps,
} from "./hevy-routines-garmin";

interface Routine {
  garmin_workout_id: string | null;
  title: string;
  status: string;
  content_hash: string;
}
interface Schedule {
  id: number;
  hevy_routine_id: string;
  schedule_id: string | null;
  scheduled_date: string;
}

/** The statements the module sends, answered from memory. */
function fakeDb() {
  const routines: Record<string, Routine> = {};
  let schedules: Schedule[] = [];
  const raw: Record<string, unknown> = {};
  const mappings: Array<{ hevy_name: string; category: number; subcategory: number }> = [];
  let nextId = 1;
  const seen: string[] = [];
  const sql = (async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const t = strings.join("?").replace(/\s+/g, " ").trim();
    seen.push(t);
    if (t.startsWith("CREATE")) return [];
    if (t.startsWith("INSERT INTO hevy_raw_data")) {
      raw[String(v[0])] = JSON.parse(String(v[1]));
      return [];
    }
    if (t.startsWith("SELECT raw_json FROM hevy_raw_data")) return Object.values(raw).map((r) => ({ raw_json: r }));
    if (t.startsWith("DELETE FROM hevy_raw_data WHERE endpoint_name = 'routine' AND NOT")) {
      const keep = new Set(v[0] as string[]);
      for (const id of Object.keys(raw)) if (!keep.has(id)) delete raw[id];
      return [];
    }
    if (t.startsWith("SELECT hevy_routine_id, garmin_workout_id, title FROM synced_routines")) {
      return Object.entries(routines)
        .filter(([, r]) => r.garmin_workout_id != null)
        .map(([id, r]) => ({ hevy_routine_id: id, garmin_workout_id: r.garmin_workout_id, title: r.title }))
        .sort((a, b) => a.title.localeCompare(b.title));
    }
    if (t.includes("FROM custom_mappings")) return mappings;
    if (t.startsWith("SELECT garmin_workout_id, status, content_hash FROM synced_routines")) {
      const r = routines[String(v[0])];
      return r ? [r] : [];
    }
    if (t.startsWith("SELECT hevy_routine_id, garmin_workout_id, status FROM synced_routines")) {
      return Object.entries(routines)
        .filter(([, r]) => r.garmin_workout_id != null)
        .map(([id, r]) => ({ hevy_routine_id: id, garmin_workout_id: r.garmin_workout_id, status: r.status }));
    }
    if (t.startsWith("INSERT INTO synced_routines")) {
      routines[String(v[0])] = { garmin_workout_id: v[1] as string | null, title: String(v[2]), status: "success", content_hash: String(v[3]) };
      return [];
    }
    if (t.startsWith("UPDATE synced_routines SET status")) {
      routines[String(v[1])].status = String(v[0]);
      return [];
    }
    if (t.startsWith("SELECT schedule_id, scheduled_date FROM routine_schedules")) {
      return schedules
        .filter((s) => s.hevy_routine_id === v[0])
        .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.id - b.id);
    }
    if (t.startsWith("INSERT INTO routine_schedules")) {
      schedules.push({ id: nextId++, hevy_routine_id: String(v[0]), schedule_id: v[1] as string | null, scheduled_date: String(v[2]) });
      return [];
    }
    if (t.startsWith("DELETE FROM routine_schedules WHERE id = (")) {
      const hit = schedules.find((s) => s.hevy_routine_id === v[0] && s.scheduled_date === v[1] && s.schedule_id === v[2]);
      schedules = schedules.filter((s) => s !== hit);
      return [];
    }
    if (t.startsWith("DELETE FROM routine_schedules WHERE hevy_routine_id")) {
      schedules = schedules.filter((s) => s.hevy_routine_id !== v[0]);
      return [];
    }
    if (t.startsWith("DELETE FROM synced_routines")) {
      delete routines[String(v[0])];
      return [];
    }
    throw new Error(`unexpected statement: ${t}`);
  }) as QueryFn;
  return {
    sql,
    seen,
    routines,
    raw,
    mappings,
    get schedules() {
      return schedules;
    },
    book: (id: string, date: string, scheduleId: string | null) =>
      schedules.push({ id: nextId++, hevy_routine_id: id, schedule_id: scheduleId, scheduled_date: date }),
  };
}

const PUSH: HevyRoutine = {
  id: "r-push",
  title: "Push",
  exercises: [
    { title: "Bench Press (Barbell)", rest_seconds: 90, sets: [1, 2, 3].map(() => ({ type: "normal", reps: 5, weight_kg: 80 })) },
    { title: "Chest Fly (Cable)", superset_id: 1, sets: [{ type: "normal", reps: 12 }] },
    { title: "Triceps Pushdown", superset_id: 1, sets: [{ type: "normal", reps: 12 }] },
    { title: "Lateral Raise (Dumbbell)", superset_id: 2, sets: [{ type: "normal", reps: 15 }] },
  ],
};
const PULL: HevyRoutine = { id: "r-pull", title: "Pull", exercises: [{ title: "Pull Up", sets: [{ type: "normal", reps: 8 }] }] };

function fakeGateway(over: Partial<RoutineGateway> = {}) {
  let next = 900;
  return {
    listWorkouts: vi.fn(async () => [] as Array<{ id: string; name: string; description: string }>),
    workoutGone: vi.fn(async () => false),
    createWorkout: vi.fn(async () => String(next++)),
    deleteWorkout: vi.fn(async () => "deleted" as const),
    schedule: vi.fn(async (_w: string, date: string) => `s-${date}`),
    unschedule: vi.fn(async () => "deleted" as const),
    ...over,
  };
}

const TODAY = "2026-05-10";

function deps(gw: ReturnType<typeof fakeGateway>, routines: HevyRoutine[] | Error = [PUSH, PULL]): RoutineDeps & { client: ReturnType<typeof vi.fn> } {
  return {
    client: vi.fn(async () => ({}) as GarminClient),
    gateway: () => gw,
    fetchRoutines: async () => {
      if (routines instanceof Error) throw routines;
      return routines;
    },
    today: TODAY,
  };
}

beforeEach(() => resetRoutineTables());
afterEach(() => vi.unstubAllEnvs());

describe("reading an action", () => {
  it("takes sync, remove and unschedule", () => {
    expect(parseRoutineAction({ action: "sync" })).toEqual({ action: "sync" });
    expect(parseRoutineAction({ action: "remove" })).toEqual({ action: "remove" });
    expect(parseRoutineAction({ action: "unschedule", date: "2026-05-11" })).toEqual({ action: "unschedule", date: "2026-05-11" });
    expect(parseRoutineAction({ action: "unschedule" })).toHaveProperty("error");
  });

  it("takes one day, or a weekly series on a weekday", () => {
    expect(parseRoutineAction({ action: "schedule", date: "2026-05-11" })).toEqual({ action: "schedule", dates: ["2026-05-11"] });
    // 2026-05-10 is a Sunday, so Mondays start on the 11th.
    expect(parseRoutineAction({ action: "schedule", start_date: "2026-05-10", weekday: 1, weeks: 3 })).toEqual({
      action: "schedule",
      dates: ["2026-05-11", "2026-05-18", "2026-05-25"],
    });
  });

  it("refuses a malformed series, a missing day and an unknown action", () => {
    expect(parseRoutineAction({ action: "schedule", start_date: "2026-05-10", weekday: 7, weeks: 3 })).toHaveProperty("error");
    expect(parseRoutineAction({ action: "schedule", start_date: "2026-05-10", weekday: 1, weeks: 53 })).toHaveProperty("error");
    expect(parseRoutineAction({ action: "schedule", date: "11/05/2026" })).toHaveProperty("error");
    expect(parseRoutineAction({ action: "delete" })).toHaveProperty("error");
    expect(parseRoutineAction(null)).toHaveProperty("error");
  });
});

describe("where a routine stands", () => {
  const row = (status: "success" | "schedule_pending" | "missing_on_garmin", contentHash = "h") => ({ garminWorkoutId: "1", status, contentHash });

  it("reads from what soma recorded and the workout it would send now", () => {
    expect(routineState(null, "h")).toBe("not_sent");
    expect(routineState(row("success"), "h")).toBe("on_garmin");
    expect(routineState(row("success"), "other")).toBe("changed");
    expect(routineState(row("schedule_pending"), "h")).toBe("pending");
    expect(routineState(row("missing_on_garmin"), "h")).toBe("missing");
  });
});

describe("the list", () => {
  it("reads Hevy, stores the copy, and counts each routine's shape", async () => {
    const db = fakeDb();
    const out = await listRoutines(db.sql, async () => [PUSH, PULL], TODAY);
    expect(out.live).toBe(true);
    expect(Object.keys(db.raw).sort()).toEqual(["r-pull", "r-push"]);
    // Only the group with two members is a superset. The lone superset_id is an ordinary exercise.
    expect(out.rows[0]).toMatchObject({ hevyId: "r-push", exercises: 4, sets: 6, supersets: 1, state: "not_sent", words: "Not on Garmin", dates: [] });
  });

  it("drops a stored routine that Hevy no longer has", async () => {
    const db = fakeDb();
    db.raw["r-old"] = { id: "r-old", title: "Old", exercises: [] };
    await listRoutines(db.sql, async () => [PUSH], TODAY);
    expect(Object.keys(db.raw)).toEqual(["r-push"]);
  });

  it("keeps the stored copy whole when Hevy cannot be read", async () => {
    const db = fakeDb();
    db.raw["r-old"] = { id: "r-old", title: "Old", exercises: [] };
    await listRoutines(db.sql, async () => {
      throw new Error("Hevy answered 503");
    }, TODAY);
    expect(Object.keys(db.raw)).toEqual(["r-old"]);
  });

  it("lists a sent routine deleted in Hevy with its days, so it can be removed from Garmin", async () => {
    const db = fakeDb();
    const gw = fakeGateway();
    await routineAction(db.sql, "r-pull", { action: "sync" }, deps(gw));
    db.book("r-pull", "2026-05-12", "s1");
    const out = await listRoutines(db.sql, async () => [PUSH], TODAY);
    expect(out.rows.map((r) => r.hevyId)).toEqual(["r-push", "r-pull"]);
    expect(out.rows[1]).toMatchObject({
      title: "Pull",
      state: "deleted_in_hevy",
      words: "Deleted in Hevy",
      exercises: null,
      garminWorkoutId: "900",
      dates: ["2026-05-12"],
    });
    const d = deps(gw, [PUSH]);
    expect(await routineAction(db.sql, "r-pull", { action: "sync" }, d)).toMatchObject({ ok: false, status: 404 });
    expect(await routineAction(db.sql, "r-pull", { action: "remove" }, d)).toMatchObject({ ok: true });
    expect((await listRoutines(db.sql, async () => [PUSH], TODAY)).rows.map((r) => r.hevyId)).toEqual(["r-push"]);
  });

  it("shows soma's stored copy and why, when Hevy cannot be read", async () => {
    const db = fakeDb();
    db.raw["r-pull"] = PULL;
    const out = await listRoutines(db.sql, async () => {
      throw new Error("Hevy answered 401");
    }, TODAY);
    expect(out).toMatchObject({ live: false, error: "Hevy answered 401" });
    expect(out.rows.map((r) => r.hevyId)).toEqual(["r-pull"]);
  });

  it("never asks Hevy in the demo", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    const fetchRoutines = vi.fn(async () => [PUSH]);
    const out = await listRoutines(fakeDb().sql, fetchRoutines, TODAY);
    expect(fetchRoutines).not.toHaveBeenCalled();
    expect(out.live).toBe(false);
  });

  it("calls a routine sent and unchanged on Garmin, with its days from today on", async () => {
    const db = fakeDb();
    const gw = fakeGateway();
    await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    db.book("r-push", "2026-05-03", "old");
    db.book("r-push", "2026-05-12", "s1");
    const row = (await listRoutines(db.sql, async () => [PUSH, PULL], TODAY)).rows[0];
    expect(row).toMatchObject({ state: "on_garmin", garminWorkoutId: "900", dates: ["2026-05-12"] });
  });

  it("uses the user's own exercise mappings for the hash, as the send does", async () => {
    const db = fakeDb();
    db.mappings.push({ hevy_name: "Pull Up", category: 0, subcategory: 1 });
    await routineAction(db.sql, "r-pull", { action: "sync" }, deps(fakeGateway()));
    expect((await listRoutines(db.sql, async () => [PULL], TODAY)).rows[0].state).toBe("on_garmin");
    // Without the mapping the routine builds differently, so it reads as changed.
    db.mappings.length = 0;
    expect((await listRoutines(db.sql, async () => [PULL], TODAY)).rows[0].state).toBe("changed");
  });

  it("calls a routine changed in Hevy since it was sent", async () => {
    const db = fakeDb();
    await routineAction(db.sql, "r-pull", { action: "sync" }, deps(fakeGateway()));
    const edited = { ...PULL, exercises: [{ title: "Pull Up", sets: [{ type: "normal", reps: 10 }] }] };
    expect((await listRoutines(db.sql, async () => [edited], TODAY)).rows[0].state).toBe("changed");
  });
});

describe("sending a routine", () => {
  it("sends the routine as Hevy has it now and records it", async () => {
    const db = fakeDb();
    const gw = fakeGateway();
    const out = await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    expect(out).toEqual({ ok: true, message: "sent to Garmin" });
    expect(gw.createWorkout).toHaveBeenCalledTimes(1);
    expect(db.routines["r-push"]).toMatchObject({ garmin_workout_id: "900", status: "success" });
  });

  it("sends nothing a second time when nothing changed", async () => {
    const db = fakeDb();
    const gw = fakeGateway();
    await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    const out = await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    expect(out).toEqual({ ok: true, message: "already on Garmin and unchanged" });
    expect(gw.createWorkout).toHaveBeenCalledTimes(1);
  });

  it("refuses when Hevy cannot be read, and never builds a Garmin client", async () => {
    const d = deps(fakeGateway(), new Error("Hevy answered 429"));
    const out = await routineAction(fakeDb().sql, "r-push", { action: "sync" }, d);
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(out.ok ? "" : out.error).toContain("Hevy answered 429");
    expect(d.client).not.toHaveBeenCalled();
  });

  it("refuses a routine Hevy does not have", async () => {
    const out = await routineAction(fakeDb().sql, "r-gone", { action: "sync" }, deps(fakeGateway()));
    expect(out).toMatchObject({ ok: false, status: 404 });
  });

  it("says what Garmin answered when it refuses the workout", async () => {
    const gw = fakeGateway({
      createWorkout: vi.fn(async () => {
        throw new Error("Garmin said no");
      }),
    });
    expect(await routineAction(fakeDb().sql, "r-push", { action: "sync" }, deps(gw))).toEqual({
      ok: false,
      status: 502,
      error: "Not sent. Garmin said no",
    });
  });

  it("sends every routine and says how many", async () => {
    const db = fakeDb();
    const gw = fakeGateway({ listWorkouts: vi.fn(async () => [{ id: "900", name: "Push", description: "" }, { id: "901", name: "Pull", description: "" }]) });
    await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    const out = await syncEveryRoutine(db.sql, deps(gw));
    expect(out).toMatchObject({ ok: true, message: "1 routine sent, 1 unchanged" });
  });

  it("refuses to send all when every routine failed", async () => {
    const gw = fakeGateway({
      createWorkout: vi.fn(async () => {
        throw new Error("Garmin said no");
      }),
    });
    expect(await syncEveryRoutine(fakeDb().sql, deps(gw))).toMatchObject({ ok: false, status: 502 });
  });
});

describe("booking days", () => {
  async function sent() {
    const db = fakeDb();
    const gw = fakeGateway();
    await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    return { db, gw };
  }

  it("books a weekly series and records each day", async () => {
    const { db, gw } = await sent();
    const out = await routineAction(db.sql, "r-push", { action: "schedule", dates: ["2026-05-11", "2026-05-18"] }, deps(gw));
    expect(out).toMatchObject({ ok: true, message: "booked on 2 dates" });
    expect(db.schedules.map((s) => `${s.scheduled_date} ${s.schedule_id}`)).toEqual(["2026-05-11 s-2026-05-11", "2026-05-18 s-2026-05-18"]);
  });

  it("leaves a day already booked and books only the past-free rest", async () => {
    const { db, gw } = await sent();
    db.book("r-push", "2026-05-11", "s-old");
    const out = await routineAction(db.sql, "r-push", { action: "schedule", dates: ["2026-05-01", "2026-05-11", "2026-05-18"] }, deps(gw));
    expect(out).toMatchObject({ ok: true, message: "booked on 1 date, 1 date already booked" });
    expect(gw.schedule).toHaveBeenCalledTimes(1);
  });

  it("refuses days that are all past, and a routine not sent yet", async () => {
    const { db, gw } = await sent();
    expect(await routineAction(db.sql, "r-push", { action: "schedule", dates: ["2026-05-01"] }, deps(gw))).toMatchObject({ ok: false, status: 400 });
    expect(await routineAction(db.sql, "r-pull", { action: "schedule", dates: ["2026-05-11"] }, deps(gw))).toMatchObject({ ok: false, status: 409 });
  });

  it("takes a routine off a day on Garmin and in soma", async () => {
    const { db, gw } = await sent();
    db.book("r-push", "2026-05-11", "s1");
    db.book("r-push", "2026-05-18", "s2");
    const out = await routineAction(db.sql, "r-push", { action: "unschedule", date: "2026-05-11" }, deps(gw));
    expect(out).toEqual({ ok: true, message: "taken off 2026-05-11" });
    expect(gw.unschedule).toHaveBeenCalledWith("s1");
    expect(db.schedules.map((s) => s.schedule_id)).toEqual(["s2"]);
  });
});

describe("removing a routine from Garmin", () => {
  it("deletes its workout and forgets it and its days", async () => {
    const db = fakeDb();
    const gw = fakeGateway();
    await routineAction(db.sql, "r-push", { action: "sync" }, deps(gw));
    db.book("r-push", "2026-05-11", "s1");
    expect(await routineAction(db.sql, "r-push", { action: "remove" }, deps(gw))).toEqual({ ok: true, message: "removed from Garmin with its dates" });
    expect(gw.deleteWorkout).toHaveBeenCalledWith("900");
    expect(db.routines["r-push"]).toBeUndefined();
    expect(db.schedules).toEqual([]);
  });

  it("refuses a routine that was never sent", async () => {
    expect(await routineAction(fakeDb().sql, "r-push", { action: "remove" }, deps(fakeGateway()))).toMatchObject({ ok: false, status: 404 });
  });
});
