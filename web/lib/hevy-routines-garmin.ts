/**
 * Hevy routines on Garmin as planned workouts (#1280).
 *
 * hevy2garmin's engine builds each workout (supersets, a repeat block for uniform sets, rest
 * steps) and makes every Garmin call, through `routineGateway`, `syncRoutine`, `scheduleRoutine`,
 * `unscheduleRoutine` and `removeRoutine`. soma keeps its own record of what it sent in two
 * tables, `synced_routines` and `routine_schedules`, which the engine reads and writes through
 * `sqlRoutineStore` below. They are created on first use, as `synced_media` is.
 *
 * Routines are read from Hevy when the list is opened and before anything is sent, and the copy
 * soma stores in `hevy_raw_data` is made to match: new and changed routines are written, and
 * routines Hevy no longer has are dropped. Nothing is ever sent from that stored copy: when Hevy
 * cannot be reached the list shows it, says so, and the send actions refuse.
 *
 * A routine soma sent and Hevy no longer has keeps its workout and its days on Garmin. The list
 * shows it as deleted in Hevy, so it can still be taken off a day or removed from Garmin.
 */
import type { GarminClient } from "garmin-auth";
import {
  HevyClient,
  recurringDates,
  removeRoutine,
  routineGateway,
  routineToGarminWorkout,
  scheduleRoutine,
  syncAllRoutines,
  syncRoutine,
  unscheduleRoutine,
  workoutContentHash,
  type HevyRoutine,
  type RoutineGateway,
  type RoutineStatus,
  type RoutineStore,
  type RoutineSyncResult,
  type WorkoutBuildOptions,
} from "hevy2garmin";
import { todayAthlete } from "./athlete-tz";
import type { QueryFn } from "./db";
import { loadCustomMappings } from "./garmin-upload-settings";
import { getHevyApiKey } from "./hevy-ingest";

let tables: Promise<void> | null = null;

/** Create the two tables when they are missing. Memoised per process; a failure is tried again. */
export function ensureRoutineTables(sql: QueryFn): Promise<void> {
  if (!tables) {
    tables = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS synced_routines (
          hevy_routine_id TEXT PRIMARY KEY,
          garmin_workout_id TEXT,
          title TEXT,
          status TEXT,
          content_hash TEXT,
          synced_at TIMESTAMPTZ DEFAULT NOW()
        )`;
      await sql`
        CREATE TABLE IF NOT EXISTS routine_schedules (
          id BIGSERIAL PRIMARY KEY,
          hevy_routine_id TEXT NOT NULL,
          schedule_id TEXT,
          scheduled_date TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS routine_schedules_routine_idx ON routine_schedules (hevy_routine_id)`;
    })().catch((err) => {
      tables = null;
      throw err;
    });
  }
  return tables;
}

/** Forget what was learned about the tables (tests). */
export function resetRoutineTables(): void {
  tables = null;
}

const asStatus = (v: unknown): RoutineStatus | null =>
  v === "success" || v === "schedule_pending" || v === "missing_on_garmin" ? v : null;

/** The engine's `RoutineStore` over soma's two tables. */
export function sqlRoutineStore(sql: QueryFn): RoutineStore {
  return {
    async routine(hevyId) {
      const rows = await sql`
        SELECT garmin_workout_id, status, content_hash FROM synced_routines WHERE hevy_routine_id = ${hevyId}`;
      const r = rows[0];
      return r
        ? { garminWorkoutId: r.garmin_workout_id ?? null, status: asStatus(r.status), contentHash: r.content_hash ?? null }
        : null;
    },
    async syncedRoutines() {
      const rows = await sql`
        SELECT hevy_routine_id, garmin_workout_id, status FROM synced_routines WHERE garmin_workout_id IS NOT NULL`;
      return rows.map((r) => ({ hevyId: r.hevy_routine_id, garminWorkoutId: r.garmin_workout_id, status: asStatus(r.status) }));
    },
    async saveRoutine(hevyId, row) {
      await sql`
        INSERT INTO synced_routines (hevy_routine_id, garmin_workout_id, title, status, content_hash, synced_at)
        VALUES (${hevyId}, ${row.garminWorkoutId}, ${row.title}, 'success', ${row.contentHash}, NOW())
        ON CONFLICT (hevy_routine_id) DO UPDATE SET
          garmin_workout_id = EXCLUDED.garmin_workout_id,
          title = EXCLUDED.title,
          status = 'success',
          content_hash = EXCLUDED.content_hash,
          synced_at = NOW()`;
    },
    async setRoutineStatus(hevyId, status) {
      await sql`UPDATE synced_routines SET status = ${status} WHERE hevy_routine_id = ${hevyId}`;
    },
    async schedules(hevyId) {
      const rows = await sql`
        SELECT schedule_id, scheduled_date FROM routine_schedules
        WHERE hevy_routine_id = ${hevyId} ORDER BY scheduled_date, id`;
      return rows.map((r) => ({ scheduleId: r.schedule_id ?? null, date: r.scheduled_date }));
    },
    async addSchedule(hevyId, s) {
      await sql`
        INSERT INTO routine_schedules (hevy_routine_id, schedule_id, scheduled_date)
        VALUES (${hevyId}, ${s.scheduleId}, ${s.date})`;
    },
    async removeSchedule(hevyId, s) {
      // One row, even when two on the same day carry the same id.
      await sql`
        DELETE FROM routine_schedules WHERE id = (
          SELECT id FROM routine_schedules
          WHERE hevy_routine_id = ${hevyId} AND scheduled_date = ${s.date}
            AND schedule_id IS NOT DISTINCT FROM ${s.scheduleId}
          ORDER BY id LIMIT 1)`;
    },
    async forgetRoutine(hevyId) {
      await sql`DELETE FROM routine_schedules WHERE hevy_routine_id = ${hevyId}`;
      await sql`DELETE FROM synced_routines WHERE hevy_routine_id = ${hevyId}`;
    },
  };
}

export interface RoutineSource {
  routines: HevyRoutine[];
  /** True when the routines came from Hevy just now, false when they are soma's stored copy. */
  live: boolean;
  /** Why Hevy was not read, when it was not. */
  error: string | null;
}

/** Every routine from Hevy, newest first. Throws when Hevy cannot be read. */
export type FetchRoutines = (sql: QueryFn) => Promise<HevyRoutine[]>;

const fetchFromHevy: FetchRoutines = async (sql) => {
  const key = await getHevyApiKey(sql);
  if (!key) throw new Error("no Hevy API key is set");
  return (await new HevyClient(key).getAllRoutines()) as HevyRoutine[];
};

/**
 * The user's routines: from Hevy when it answers, with soma's stored copy brought up to date, and
 * otherwise that stored copy with the reason. In demo mode Hevy is never asked.
 */
export async function loadRoutines(sql: QueryFn, fetchRoutines: FetchRoutines = fetchFromHevy): Promise<RoutineSource> {
  let error: string;
  if (process.env.DEMO_MODE === "true") {
    error = "this is the demo, which does not read Hevy";
  } else {
    try {
      const routines = await fetchRoutines(sql);
      const ids: string[] = [];
      for (const r of routines) {
        if (r.id == null) continue;
        ids.push(String(r.id));
        await sql`
          INSERT INTO hevy_raw_data (hevy_id, endpoint_name, raw_json, synced_at)
          VALUES (${String(r.id)}, 'routine', ${JSON.stringify(r)}::jsonb, NOW())
          ON CONFLICT (hevy_id, endpoint_name) DO UPDATE SET raw_json = EXCLUDED.raw_json, synced_at = NOW()`;
      }
      // Hevy answered with its whole list (a failed page throws), so a stored routine missing from
      // it was deleted in Hevy.
      await sql`DELETE FROM hevy_raw_data WHERE endpoint_name = 'routine' AND NOT (hevy_id = ANY(${ids}::text[]))`;
      return { routines, live: true, error: null };
    } catch (err) {
      error = (err as Error).message;
    }
  }
  const rows = await sql`
    SELECT raw_json FROM hevy_raw_data WHERE endpoint_name = 'routine'
    ORDER BY raw_json->>'updated_at' DESC NULLS LAST`;
  return { routines: rows.map((r) => r.raw_json as HevyRoutine), live: false, error };
}

/** How soma builds every routine, so the hash the list compares is the one a send records. */
export async function routineBuildOptions(sql: QueryFn): Promise<WorkoutBuildOptions> {
  return { customMappings: await loadCustomMappings(sql) };
}

export type RoutineState = "not_sent" | "on_garmin" | "changed" | "missing" | "pending" | "deleted_in_hevy";

export const ROUTINE_STATE_WORDS: Record<RoutineState, string> = {
  not_sent: "Not on Garmin",
  on_garmin: "On Garmin",
  changed: "Changed in Hevy since it was sent",
  missing: "Deleted on Garmin",
  pending: "Some dates still to book",
  deleted_in_hevy: "Deleted in Hevy",
};

/** Where a routine stands, from what soma recorded and the hash of the workout it would send now. */
export function routineState(
  synced: { garminWorkoutId: string | null; status: RoutineStatus | null; contentHash: string | null } | null,
  currentHash: string,
): RoutineState {
  if (!synced) return "not_sent";
  if (synced.status === "missing_on_garmin") return "missing";
  if (synced.status === "schedule_pending") return "pending";
  if (synced.contentHash !== currentHash) return "changed";
  return "on_garmin";
}

export interface RoutineRow {
  hevyId: string;
  title: string;
  /** The routine's shape, null for one deleted in Hevy. */
  exercises: number | null;
  sets: number | null;
  /** How many supersets the routine has. */
  supersets: number | null;
  updatedAt: string | null;
  state: RoutineState;
  words: string;
  garminWorkoutId: string | null;
  /** Booked dates from today on, earliest first. */
  dates: string[];
}

function shape(routine: HevyRoutine) {
  const exercises = routine.exercises ?? [];
  const groups = new Set(exercises.map((e) => e.superset_id).filter((id) => id != null).map(String));
  return {
    exercises: exercises.length,
    sets: exercises.reduce((n, e) => n + (e.sets?.length ?? 0), 0),
    supersets: [...groups].filter((g) => exercises.filter((e) => String(e.superset_id) === g).length >= 2).length,
  };
}

/** The routines with where each stands on Garmin and its booked dates. */
export async function listRoutines(
  sql: QueryFn,
  fetchRoutines?: FetchRoutines,
  today: string = todayAthlete(),
): Promise<RoutineSource & { rows: RoutineRow[]; today: string }> {
  await ensureRoutineTables(sql);
  const source = await loadRoutines(sql, fetchRoutines);
  const options = await routineBuildOptions(sql);
  const store = sqlRoutineStore(sql);
  const rows: RoutineRow[] = [];
  for (const routine of source.routines) {
    const hevyId = String(routine.id ?? "");
    if (!hevyId) continue;
    const synced = await store.routine(hevyId);
    const state = routineState(synced, workoutContentHash(routineToGarminWorkout(routine, options)));
    const dates = (await store.schedules(hevyId)).map((s) => s.date).filter((d) => d >= today);
    rows.push({
      hevyId,
      title: String(routine.title ?? routine.name ?? "Routine"),
      ...shape(routine),
      updatedAt: (routine as { updated_at?: string }).updated_at ?? null,
      state,
      words: ROUTINE_STATE_WORDS[state],
      garminWorkoutId: synced?.garminWorkoutId ?? null,
      dates: [...new Set(dates)],
    });
  }
  // Routines soma sent that are not in the list: deleted in Hevy, still on Garmin.
  const listed = new Set(rows.map((r) => r.hevyId));
  const sent = await sql`
    SELECT hevy_routine_id, garmin_workout_id, title FROM synced_routines
    WHERE garmin_workout_id IS NOT NULL ORDER BY title`;
  for (const r of sent) {
    const hevyId = String(r.hevy_routine_id);
    if (listed.has(hevyId)) continue;
    const dates = (await store.schedules(hevyId)).map((s) => s.date).filter((d) => d >= today);
    rows.push({
      hevyId,
      title: String(r.title ?? "Routine"),
      exercises: null,
      sets: null,
      supersets: null,
      updatedAt: null,
      state: "deleted_in_hevy",
      words: ROUTINE_STATE_WORDS.deleted_in_hevy,
      garminWorkoutId: r.garmin_workout_id,
      dates: [...new Set(dates)],
    });
  }
  return { ...source, rows, today };
}

export interface RoutineDeps {
  /** The signed-in Garmin client, built only once an action needs Garmin. */
  client: () => Promise<GarminClient>;
  /** The Garmin calls over that client: the engine's own, unless a test passes spies. */
  gateway?: (client: GarminClient) => RoutineGateway;
  fetchRoutines?: FetchRoutines;
  today?: string;
}

export type RoutineActionResult =
  | { ok: true; message: string; results?: unknown }
  | { ok: false; status: number; error: string };

export type RoutineAction =
  | { action: "sync" }
  | { action: "schedule"; dates: string[] }
  | { action: "unschedule"; date: string }
  | { action: "remove" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Read an action's body: `sync`, `remove`, `unschedule` with a `date`, or `schedule` with a
 * `date`, or with `weekday` (0 Sunday to 6 Saturday), `start_date` and `weeks` for a weekly series.
 */
export function parseRoutineAction(body: unknown): RoutineAction | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  switch (b.action) {
    case "sync":
    case "remove":
      return { action: b.action };
    case "unschedule":
      return typeof b.date === "string" && DATE.test(b.date) ? { action: "unschedule", date: b.date } : { error: "unschedule needs a date (YYYY-MM-DD)" };
    case "schedule": {
      if (b.weekday !== undefined || b.weeks !== undefined || b.start_date !== undefined) {
        const weekday = Number(b.weekday);
        const weeks = Number(b.weeks);
        const start = typeof b.start_date === "string" ? b.start_date : "";
        if (!DATE.test(start) || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Number.isInteger(weeks) || weeks < 1 || weeks > 52) {
          return { error: "a weekly series needs start_date (YYYY-MM-DD), weekday (0 to 6) and weeks (1 to 52)" };
        }
        return { action: "schedule", dates: recurringDates(start, weekday, weeks) };
      }
      return typeof b.date === "string" && DATE.test(b.date) ? { action: "schedule", dates: [b.date] } : { error: "schedule needs a date (YYYY-MM-DD)" };
    }
    default:
      return { error: "action must be sync, schedule, unschedule or remove" };
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function syncWords(r: RoutineSyncResult): string {
  if (r.status === "skipped") return "already on Garmin and unchanged";
  if (r.status === "error") return `not sent. ${r.error ?? ""}`.trim();
  return r.schedulePending ? "sent to Garmin, some dates are still to book" : "sent to Garmin";
}

/** One action on one routine. Reads Hevy first for a send, and refuses when it cannot. */
export async function routineAction(
  sql: QueryFn,
  hevyId: string,
  action: RoutineAction,
  deps: RoutineDeps,
): Promise<RoutineActionResult> {
  await ensureRoutineTables(sql);
  const store = sqlRoutineStore(sql);
  const gateway = async () => (deps.gateway ?? routineGateway)(await deps.client());
  const today = deps.today ?? todayAthlete();

  if (action.action === "sync") {
    const source = await loadRoutines(sql, deps.fetchRoutines);
    if (!source.live) return { ok: false, status: 409, error: `Hevy could not be read (${source.error}), so nothing was sent.` };
    const routine = source.routines.find((r) => String(r.id) === hevyId);
    if (!routine) return { ok: false, status: 404, error: "Hevy has no routine with this id." };
    const out = await syncRoutine(await gateway(), store, routine, { ...(await routineBuildOptions(sql)), today });
    if (out.status === "error") return { ok: false, status: 502, error: `Not sent. ${out.error ?? ""}`.trim() };
    return { ok: true, message: syncWords(out) };
  }

  const synced = await store.routine(hevyId);
  if (action.action === "remove") {
    if (!synced) return { ok: false, status: 404, error: "This routine was never sent to Garmin." };
    const out = await removeRoutine(await gateway(), store, hevyId);
    return out.status === "removed"
      ? { ok: true, message: "removed from Garmin with its dates" }
      : { ok: false, status: 502, error: `Not removed. ${out.error ?? ""}`.trim() };
  }

  if (action.action === "unschedule") {
    const out = await unscheduleRoutine(await gateway(), store, hevyId, action.date);
    if (out.status === "error") return { ok: false, status: 502, error: `Not taken off. ${out.error ?? ""}`.trim() };
    return { ok: true, message: out.removed ? `taken off ${action.date}` : `was not booked on ${action.date}` };
  }

  const future = action.dates.filter((d) => d >= today);
  if (!future.length) return { ok: false, status: 400, error: "Every date asked for is in the past." };
  if (!synced?.garminWorkoutId) return { ok: false, status: 409, error: "Send the routine to Garmin before booking it." };
  const out = await scheduleRoutine(await gateway(), store, hevyId, future);
  if (out.error) return { ok: false, status: 409, error: `Not booked. ${out.error}.` };
  const booked = out.results.filter((r) => r.status === "scheduled").length;
  const already = out.results.filter((r) => r.status === "already").length;
  const failed = out.results.filter((r) => r.status === "error");
  if (!booked && !already) return { ok: false, status: 502, error: `Not booked. ${failed[0]?.error ?? ""}`.trim() };
  const parts = [booked ? `booked on ${plural(booked, "date")}` : null, already ? `${plural(already, "date")} already booked` : null, failed.length ? `${plural(failed.length, "date")} refused by Garmin` : null];
  return { ok: true, message: parts.filter(Boolean).join(", "), results: out.results };
}

/** Send every routine from Hevy to Garmin, then flag the ones whose workout is gone from Garmin. */
export async function syncEveryRoutine(sql: QueryFn, deps: RoutineDeps): Promise<RoutineActionResult> {
  await ensureRoutineTables(sql);
  const source = await loadRoutines(sql, deps.fetchRoutines);
  if (!source.live) return { ok: false, status: 409, error: `Hevy could not be read (${source.error}), so nothing was sent.` };
  const gateway = (deps.gateway ?? routineGateway)(await deps.client());
  const options = { ...(await routineBuildOptions(sql)), today: deps.today ?? todayAthlete() };
  const out = await syncAllRoutines(gateway, sqlRoutineStore(sql), source.routines, options);
  const count = (s: string) => out.results.filter((r) => r.status === s).length;
  const failed = out.results.filter((r) => r.status === "error");
  const parts = [
    `${plural(count("synced"), "routine")} sent`,
    `${count("skipped")} unchanged`,
    failed.length ? `${failed.length} not sent (${failed.map((r) => r.title).join(", ")})` : null,
    out.reconciled.length ? `${plural(out.reconciled.length, "routine")} changed state on Garmin` : null,
  ];
  const message = parts.filter(Boolean).join(", ");
  // Refused only when routines were asked for and not one of them reached Garmin.
  if (out.results.length > 0 && failed.length === out.results.length) return { ok: false, status: 502, error: `Nothing sent. ${failed[0].error ?? ""}`.trim() };
  return { ok: true, message, results: out.results };
}
