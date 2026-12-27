/**
 * Workouts deleted in Hevy.
 *
 * The incremental pull (hevy-ingest) reads the newest pages and stops at the first page it already
 * has, so it can add and change workouts and never sees that one is gone. This compares the stored
 * workouts with the whole Hevy list, once a day and at once when the two counts differ.
 *
 * A workout Hevy no longer has is HIDDEN, not removed: its `hevy_raw_data` label changes from
 * 'workout' to 'workout_deleted', so every reader of workouts leaves it out while its data stays,
 * and the moment of hiding is its `synced_at`. Its training load is removed, because the fitness
 * chart sums every training_load row, and it is computed again if the workout comes back.
 *
 * Nothing is hidden on a list that is not certainly complete, and Hevy is asked for each missing
 * workout by id before it is hidden.
 */
import type { HevyClient } from "hevy2garmin";
import type { QueryFn } from "./db";
import { syncAllWorkouts, upsertHevyRaw, type HevySyncResult } from "./hevy-ingest";
import type { HevyWorkout } from "./hevy-types";

export const DELETED_LABEL = "workout_deleted";
const STATE_KEY = "hevy_full_compare";
const HOUR_MS = 3_600_000;
/** The whole list is read this often when nothing asks for it sooner. */
export const COMPARE_EVERY_HOURS = 24;
/** After a list that was not complete, the next try waits this long. */
export const RETRY_HOURS = 3;

type ListClient = Pick<HevyClient, "getWorkoutCount" | "getWorkouts" | "getWorkout">;

export interface CompareState {
  /** The last read that was complete, ISO. */
  comparedAt: string | null;
  /** The last read of any kind, ISO. */
  triedAt: string;
  /** Stored workouts minus Hevy's count after that read. */
  difference: number;
}

export interface CompareResult {
  /** Whether the whole list was read. */
  ran: boolean;
  hidden: number;
  /** Workouts Hevy has that were not stored, fetched now (a hidden one that returned included). */
  fetched: number;
  /** Why nothing was compared, when that was so. */
  note: string;
}

export function compareIsDue(state: CompareState | null, difference: number, now: Date): boolean {
  if (!state) return true;
  const hoursSince = (iso: string | null) => (iso ? (now.getTime() - Date.parse(iso)) / HOUR_MS : Infinity);
  const complete = state.comparedAt !== null && state.comparedAt === state.triedAt;
  if (!complete && hoursSince(state.triedAt) < RETRY_HOURS) return false;
  if (!complete || hoursSince(state.comparedAt) >= COMPARE_EVERY_HOURS) return true;
  // A difference the last complete read already saw and could not explain is not news.
  return difference !== 0 && difference !== state.difference;
}

/**
 * Every workout in Hevy by id, or the reason the list cannot be trusted. It counts as complete only
 * when no page failed and the ids add up to Hevy's own count, taken before and after the read: a
 * workout added or deleted meanwhile moves the pages, and one could be skipped.
 */
export async function readWholeList(
  client: ListClient,
  pageSize = 10,
): Promise<{ workouts: Map<string, HevyWorkout> } | { incomplete: string }> {
  const workouts = new Map<string, HevyWorkout>();
  try {
    const before = await client.getWorkoutCount();
    for (let page = 1, pages = 1; page <= pages; page++) {
      const data = await client.getWorkouts(page, pageSize);
      const list = (data.workouts ?? []) as HevyWorkout[];
      if (!list.length) return { incomplete: `page ${page} of ${data.page_count ?? "?"} was empty` };
      for (const w of list) if (w.id) workouts.set(w.id, w);
      pages = data.page_count ?? page;
    }
    const after = await client.getWorkoutCount();
    if (before !== after || workouts.size !== after) {
      return { incomplete: `read ${workouts.size} workouts, Hevy counted ${before} before and ${after} after` };
    }
  } catch (e) {
    return { incomplete: (e as Error).message };
  }
  return { workouts };
}

async function readState(sql: QueryFn): Promise<CompareState | null> {
  const rows = await sql`SELECT value FROM app_cache WHERE key = ${STATE_KEY} LIMIT 1`;
  const value = rows[0]?.value;
  return (typeof value === "string" ? JSON.parse(value) : value) ?? null;
}

async function writeState(sql: QueryFn, state: CompareState): Promise<void> {
  await sql`
    INSERT INTO app_cache (key, value, updated_at) VALUES (${STATE_KEY}, ${JSON.stringify(state)}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
}

/** Hide one workout and drop its training load, in one statement. Returns whether it was there. */
async function hideWorkout(sql: QueryFn, hevyId: string): Promise<boolean> {
  const rows = await sql`
    WITH hidden AS (
      UPDATE hevy_raw_data SET endpoint_name = 'workout_deleted', synced_at = NOW()
      WHERE hevy_id = ${hevyId} AND endpoint_name = 'workout'
      RETURNING id
    ), dropped AS (
      DELETE FROM training_load t USING hidden h
      WHERE t.source = 'hevy' AND t.hevy_id = h.id::text
      RETURNING t.id
    )
    SELECT (SELECT count(*) FROM hidden)::int AS hidden, (SELECT count(*) FROM dropped)::int AS loads`;
  return Number(rows[0]?.hidden) > 0;
}

/** Hide what is gone from Hevy and fetch what is missing here, when a comparison is due. */
export async function compareWithHevy(
  client: ListClient,
  sql: QueryFn,
  hevyCount: number,
  now: Date = new Date(),
): Promise<CompareResult> {
  const rows = await sql`SELECT hevy_id FROM hevy_raw_data WHERE endpoint_name = 'workout'`;
  const stored = new Set(rows.map((r) => String(r.hevy_id)));
  const state = await readState(sql);
  if (!compareIsDue(state, stored.size - hevyCount, now)) return { ran: false, hidden: 0, fetched: 0, note: "not due" };

  const tried = now.toISOString();
  const giveUp = async (note: string): Promise<CompareResult> => {
    console.warn(`  Hevy comparison left everything as it was: ${note}`);
    await writeState(sql, { comparedAt: state?.comparedAt ?? null, triedAt: tried, difference: stored.size - hevyCount });
    return { ran: true, hidden: 0, fetched: 0, note };
  };

  const list = await readWholeList(client);
  if ("incomplete" in list) return giveUp(list.incomplete);
  const { workouts } = list;
  if (!workouts.size) return giveUp("Hevy's list is empty");
  // The key of another account gives a complete list too, with none of these workouts in it.
  if (stored.size && ![...stored].some((id) => workouts.has(id))) return giveUp("Hevy's list has none of the stored workouts");

  let fetched = 0;
  for (const [id, workout] of workouts) {
    if (stored.has(id)) continue;
    await upsertHevyRaw(sql, id, "workout", workout);
    fetched += 1;
  }

  let hidden = 0;
  for (const id of stored) {
    if (workouts.has(id)) continue;
    if (await client.getWorkout(id)) {
      console.warn(`  Hevy still answers for ${id}, which its list leaves out. Kept.`);
      continue;
    }
    if (await hideWorkout(sql, id)) {
      hidden += 1;
      console.log(`  Workout ${id} was deleted in Hevy, now hidden.`);
    }
  }
  await writeState(sql, { comparedAt: tried, triedAt: tried, difference: stored.size + fetched - hidden - workouts.size });
  return { ran: true, hidden, fetched, note: "" };
}

/** The pull every sync runs: the newest workouts, then the comparison when it is due. */
export async function pullHevyWorkouts(
  client: HevyClient,
  sql: QueryFn,
  now: Date = new Date(),
): Promise<HevySyncResult & { compared: CompareResult }> {
  const pull = await syncAllWorkouts(client, sql);
  return { ...pull, compared: await compareWithHevy(client, sql, pull.totalCount, now) };
}

/**
 * The Garmin activities that are copies of hidden workouts. A copy stays on Garmin, so the ingest
 * keeps bringing it back, and without this the session would count again through that door.
 *
 * Only strength activities, and none that a workout still in Hevy claims too, as in pmc-stream.
 * With `keepClosedDays`, a copy still counts on a food day that was closed before the workout was
 * hidden, because a closed day keeps its numbers.
 */
export async function hiddenGarminCopies(sql: QueryFn, opts: { keepClosedDays?: boolean } = {}): Promise<string[]> {
  const rows = await sql`
    SELECT DISTINCT we.garmin_activity_id::text AS id
    FROM workout_enrichment we
    JOIN hevy_raw_data h ON h.hevy_id = we.hevy_id AND h.endpoint_name = 'workout_deleted'
    JOIN garmin_activity_raw g ON g.activity_id = we.garmin_activity_id AND g.endpoint_name = 'summary'
      AND g.raw_json->'activityType'->>'typeKey' = 'strength_training'
    LEFT JOIN nutrition_day n ON n.date = we.workout_date
    WHERE NOT EXISTS (
        SELECT 1 FROM workout_enrichment other
        JOIN hevy_raw_data live ON live.hevy_id = other.hevy_id AND live.endpoint_name = 'workout'
        WHERE other.garmin_activity_id = we.garmin_activity_id)
      AND (NOT ${opts.keepClosedDays ?? false}::boolean
        OR n.status IS DISTINCT FROM 'closed'
        OR h.synced_at < (n.plan->'reconciled'->>'reconciled_at')::timestamptz)`;
  return rows.map((r) => String(r.id));
}
