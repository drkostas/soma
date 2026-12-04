/**
 * Where each Hevy workout stands on its way to Garmin, and what the user can do about it (#1279).
 *
 * The record is `activity_sync_log`, which stays append-only: an action is a new row, and a
 * workout's state is its NEWEST row for Garmin. hevy2garmin keeps a row per workout and
 * overwrites or deletes it; soma keeps the history, so a workout skipped and later put back
 * still shows both. The statuses the upload writes are `sent`, `external`, `retry` and
 * `rejected`. The user's actions add three.
 *
 * - `skipped`: never upload it (hevy2garmin's Skip, and its Abandon for a stuck upload, since
 *   soma holds no half-finished upload to abandon).
 * - `manual`: it is on Garmin already, as the activity given if one was (Mark as synced).
 * - `unsynced`: back in the queue. The next sync treats it as new, and Garmin's refusals are
 *   counted again from zero (Retry, for a workout soma gave up on).
 *
 * A workout soma uploaded is not offered back to the queue here. soma keeps its own copy of the
 * Garmin activities, so the next sync would match the workout to that copy, even after the
 * activity was deleted on Garmin, and nothing would happen. It can be sent again instead, into the
 * same activity, which is what a workout edited in Hevy after it synced needs. That action and
 * the one that looks for a refused workout on Garmin need Garmin itself, so they live in
 * `hevy-garmin-remote`. The rows they write are the same kind: the resend repeats the row the
 * workout had, with the new Hevy version, and the look-up writes `unsynced` with the activity it
 * found.
 */
import { editedSinceSync, isWithinSyncWindow, parseStartDate } from "hevy2garmin";
import type { QueryFn } from "./db";
import { waitsForWatch } from "./gym-watch";
import { MAX_REJECTED_TRIES, SETTLED_STATUSES } from "./hevy-upload";
import { hevyVersion, sourceVersionColumn } from "./sync-log-version";

export { SETTLED_STATUSES };

/** Whether a workout whose newest ledger row has this status is out of the queue. */
export function isSettled(latest: string | null | undefined): boolean {
  return latest != null && (SETTLED_STATUSES as readonly string[]).includes(latest);
}

export type QueueAction = "skip" | "mark" | "requeue" | "resend" | "reconcile";

/** The actions that only write the ledger. The other two read or write Garmin. */
export type LedgerAction = "skip" | "mark" | "requeue";

/** What the list shows for one workout, decided from its rows below. */
export type QueueState =
  | "on_garmin" // soma uploaded it, or merged it into the watch recording
  | "edited" // on Garmin as above, and edited in Hevy since
  | "named" // the watch recorded it and soma only named it
  | "marked" // the user said it is on Garmin
  | "skipped" // the user said never upload it
  | "stuck" // Garmin refused it MAX_REJECTED_TRIES times and soma stopped trying
  | "retrying" // Garmin refused it, and the next sync tries again
  | "matched" // matched by time to an activity already on Garmin, with nothing in the ledger
  | "before_start" // waiting, but it started before the start date, so it is never uploaded
  | "waiting" // waiting for a watch recording, inside the grace period
  | "queued"; // uploads on the next sync

/** One workout as the list reads it. */
export interface QueueRow {
  hevy_id: string;
  title: string | null;
  start_time: string | null;
  end_time: string | null;
  workout_date: string | null;
  /** workout_enrichment.status, 'enriched' until it is on Garmin. */
  enrichment: string;
  garmin_activity_id: string | null;
  /** The newest ledger row for Garmin, or null when there is none. */
  latest: string | null;
  latest_activity_id: string | null;
  latest_error: string | null;
  latest_at: string | null;
  /** The Hevy version the newest row was written for, when it recorded one. */
  latest_version: string | null;
  /** The workout's current Hevy version (`updated_at`). */
  updated_at: string | null;
  /** Garmin's refusals since the workout last went back to the queue. */
  refusals: number;
}

export interface QueueContext {
  startDate: string | null;
  graceMinutes: number;
  now: Date;
}

/** The state shown for one row (pure). */
export function queueState(row: QueueRow, ctx: QueueContext): QueueState {
  switch (row.latest) {
    case "sent":
    case "external":
      // Only a recorded version can say the workout changed since. A row without one is not edited.
      if (editedSinceSync(row.updated_at, row.latest_version)) return "edited";
      return row.latest === "sent" ? "on_garmin" : "named";
    case "manual":
      return "marked";
    case "skipped":
      return "skipped";
  }
  // Paired by time with an activity already on Garmin. This wins over a refusal, since Garmin
  // refuses a duplicate of an activity it holds, and the next time match then finds it.
  if (row.enrichment !== "enriched") return "matched";
  if (row.latest === "rejected") return "stuck";
  if (!isWithinSyncWindow(row.start_time, parseStartDate(ctx.startDate))) return "before_start";
  if (row.latest === "retry") return "retrying";
  if (waitsForWatch({ end_time: row.end_time ?? undefined }, ctx.graceMinutes, ctx.now)) return "waiting";
  return "queued";
}

/**
 * The actions a row in this state offers (pure). A workout soma put on Garmin can be sent again
 * into the same activity, which needs the activity's id. A refused one can be looked for on Garmin.
 */
export function allowedActions(state: QueueState, hasActivity = true): QueueAction[] {
  switch (state) {
    case "on_garmin":
    case "named":
    case "edited":
      return hasActivity ? ["resend"] : [];
    case "queued":
    case "waiting":
    case "before_start":
      return ["skip", "mark"];
    case "retrying":
      return ["reconcile", "skip", "mark"];
    case "stuck":
      return ["requeue", "reconcile", "skip", "mark"];
    case "skipped":
      return ["requeue", "mark"];
    case "marked":
      return ["requeue"];
    default:
      return [];
  }
}

/** A Garmin activity id as the user typed it: digits only, or nothing. */
export function parseActivityId(value: unknown): { id: string | null } | { error: string } {
  if (value === undefined || value === null || value === "") return { id: null };
  const s = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  // A link to the activity works too, since that is what Garmin Connect shows.
  const m = s.match(/^(?:https?:\/\/connect\.garmin\.com\/modern\/activity\/)?(\d{1,20})\/?$/);
  return m ? { id: m[1] } : { error: "The Garmin activity is its number, or its Garmin Connect link" };
}

/**
 * The workouts the list shows: every one that is waiting or that the user or Garmin stopped,
 * whatever its age, and the rest from the last `days` days, newest first.
 */
export async function loadQueueRows(sql: QueryFn, now: Date = new Date(), days = 30): Promise<QueueRow[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = await sql`
    SELECT we.hevy_id, we.hevy_title AS title, we.status AS enrichment,
           we.garmin_activity_id::text AS garmin_activity_id, we.workout_date::text AS workout_date,
           h.raw_json->>'start_time' AS start_time, h.raw_json->>'end_time' AS end_time,
           h.raw_json->>'updated_at' AS updated_at,
           last.status AS latest, last.destination_id AS latest_activity_id,
           last.error_message AS latest_error, last.processed_at::text AS latest_at,
           last.source_version AS latest_version,
           (SELECT count(*)::int FROM activity_sync_log r
             WHERE r.source_platform = 'hevy' AND r.source_id = we.hevy_id AND r.destination = 'garmin'
               AND r.status IN ('retry', 'rejected')
               AND r.id > COALESCE((SELECT max(u.id) FROM activity_sync_log u
                 WHERE u.source_platform = 'hevy' AND u.source_id = we.hevy_id
                   AND u.destination = 'garmin' AND u.status = 'unsynced'), 0)) AS refusals
    FROM workout_enrichment we
    JOIN hevy_raw_data h ON h.hevy_id = we.hevy_id AND h.endpoint_name = 'workout'
    LEFT JOIN LATERAL (
      -- Read through to_jsonb so a database whose ledger has no source_version yet still lists.
      SELECT l.status, l.destination_id, l.error_message, l.processed_at,
             to_jsonb(l)->>'source_version' AS source_version
      FROM activity_sync_log l
      WHERE l.source_platform = 'hevy' AND l.source_id = we.hevy_id AND l.destination = 'garmin'
      ORDER BY l.id DESC LIMIT 1
    ) last ON true
    WHERE we.workout_date >= ${since}
       OR last.status IN ('retry', 'rejected', 'skipped', 'manual', 'unsynced')
       OR (we.status = 'enriched' AND last.status IS NULL)
       -- Edited in Hevy since it synced, compared in whole seconds as editedSinceSync does. The
       -- CASE keeps a value that is not a timestamp from being cast at all.
       OR (last.status IN ('sent', 'external') AND CASE
             WHEN last.source_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
              AND h.raw_json->>'updated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
             THEN date_trunc('second', (h.raw_json->>'updated_at')::timestamptz)
                > date_trunc('second', last.source_version::timestamptz)
             ELSE false END)
    ORDER BY we.workout_date DESC NULLS LAST, we.hevy_id`;
  return rows.map((r) => ({
    hevy_id: String(r.hevy_id),
    title: r.title ?? null,
    start_time: r.start_time ?? null,
    end_time: r.end_time ?? null,
    workout_date: r.workout_date ?? null,
    enrichment: String(r.enrichment ?? ""),
    garmin_activity_id: r.garmin_activity_id ?? null,
    latest: r.latest ?? null,
    latest_activity_id: r.latest_activity_id ?? null,
    latest_error: r.latest_error ?? null,
    latest_at: r.latest_at ?? null,
    latest_version: r.latest_version ?? null,
    updated_at: r.updated_at ?? null,
    refusals: Number(r.refusals ?? 0),
  }));
}

/** The newest ledger row for one workout: its status, activity and recorded Hevy version. */
export async function latestStatus(
  sql: QueryFn,
  hevyId: string,
): Promise<{ status: string | null; activityId: string | null; version: string | null }> {
  const rows = await sql`
    SELECT l.status, l.destination_id, to_jsonb(l)->>'source_version' AS source_version
    FROM activity_sync_log l
    WHERE l.source_platform = 'hevy' AND l.source_id = ${hevyId} AND l.destination = 'garmin'
    ORDER BY l.id DESC LIMIT 1`;
  return {
    status: rows[0]?.status ?? null,
    activityId: rows[0]?.destination_id ?? null,
    version: rows[0]?.source_version ?? null,
  };
}

/** One workout as an action sees it: its row, its state, and the Hevy workout itself. */
export interface WorkoutState {
  row: QueueRow;
  state: QueueState;
  /** The stored Hevy workout (`hevy_raw_data.raw_json`). */
  workout: Record<string, unknown>;
}

/** Read one workout's state for an action, or null when soma does not have it. */
export async function loadWorkoutState(sql: QueryFn, hevyId: string, ctx: QueueContext): Promise<WorkoutState | null> {
  const found = await sql`
    SELECT we.status, we.garmin_activity_id::text AS garmin_activity_id, we.workout_date::text AS workout_date,
           h.raw_json AS raw
    FROM workout_enrichment we
    JOIN hevy_raw_data h ON h.hevy_id = we.hevy_id AND h.endpoint_name = 'workout'
    WHERE we.hevy_id = ${hevyId}`;
  if (!found.length) return null;
  const raw = found[0].raw;
  const workout = (typeof raw === "string" ? JSON.parse(raw) : raw ?? {}) as Record<string, unknown>;
  const latest = await latestStatus(sql, hevyId);
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const row: QueueRow = {
    hevy_id: hevyId,
    title: text(workout.title),
    start_time: text(workout.start_time),
    end_time: text(workout.end_time),
    workout_date: found[0].workout_date ?? null,
    enrichment: String(found[0].status ?? ""),
    garmin_activity_id: found[0].garmin_activity_id ?? null,
    latest: latest.status,
    latest_activity_id: latest.activityId,
    latest_error: null,
    latest_at: null,
    latest_version: latest.version,
    updated_at: hevyVersion(workout),
    refusals: 0,
  };
  return { row, state: queueState(row, ctx), workout };
}

export type ActionResult =
  | { ok: true; state: QueueState; message?: string }
  | { ok: false; status: 404 | 409 | 502; error: string };

export const NOT_FOUND: ActionResult = { ok: false, status: 404, error: "No Hevy workout with that id" };
export const CHANGED: ActionResult = { ok: false, status: 409, error: "The workout changed meanwhile. Reload and try again." };

/** The refusal for an action the workout's state does not offer, or null when it does. */
export function refusal(w: WorkoutState, action: QueueAction): ActionResult | null {
  if (allowedActions(w.state, Boolean(w.row.latest_activity_id)).includes(action)) return null;
  return { ok: false, status: 409, error: `Not possible for this workout (${STATE_WORDS[w.state]})` };
}

/**
 * Apply one ledger action to one workout, after checking the workout exists and the action fits
 * its current state, so a stale page cannot skip a workout that has since been uploaded.
 */
export async function applyQueueAction(
  sql: QueryFn,
  hevyId: string,
  action: LedgerAction,
  activityId: string | null,
  ctx: QueueContext,
): Promise<ActionResult> {
  const w = await loadWorkoutState(sql, hevyId, ctx);
  if (!w) return NOT_FOUND;
  const refused = refusal(w, action);
  if (refused) return refused;
  const { row } = w;
  const latest = { status: row.latest, activityId: row.latest_activity_id };
  const changed = CHANGED;

  if (action === "skip") {
    if (!(await appendIfUnchanged(sql, hevyId, "skipped", null, latest.status))) return changed;
    return { ok: true, state: "skipped" };
  }

  if (action === "mark") {
    if (!(await appendIfUnchanged(sql, hevyId, "manual", activityId, latest.status, row.updated_at))) return changed;
    if (activityId) {
      await sql`
        UPDATE workout_enrichment
        SET garmin_activity_id = ${activityId}, status = 'uploaded', updated_at = NOW()
        WHERE hevy_id = ${hevyId}`;
    }
    return { ok: true, state: "marked" };
  }

  // requeue
  if (!(await appendIfUnchanged(sql, hevyId, "unsynced", null, latest.status))) return changed;
  // A pairing that the user's own mark made goes with the mark. One the time match made stays, and
  // the next sync's match decides it again, which is what keeps a workout already on Garmin from
  // being uploaded twice.
  if (latest.status === "manual" && latest.activityId && latest.activityId === row.garmin_activity_id) {
    await sql`
      UPDATE workout_enrichment
      SET garmin_activity_id = NULL, status = 'enriched', updated_at = NOW()
      WHERE hevy_id = ${hevyId} AND garmin_activity_id = ${latest.activityId}`;
  }
  return { ok: true, state: "queued" };
}

/**
 * Append a ledger row only while the workout's newest row is still `expected`, in one statement,
 * so an upload that lands between the check and the write is never buried under a stale action.
 * Answers whether the row was written. `sourceVersion` is kept when the ledger has the column.
 */
export async function appendIfUnchanged(
  sql: QueryFn,
  hevyId: string,
  status: "skipped" | "manual" | "unsynced" | "sent" | "external",
  destinationId: string | null,
  expected: string | null,
  sourceVersion: string | null = null,
): Promise<boolean> {
  if (sourceVersion && (await sourceVersionColumn(sql))) {
    const rows = await sql`
      INSERT INTO activity_sync_log (source_platform, source_id, destination, destination_id, status, source_version)
      SELECT 'hevy', ${hevyId}, 'garmin', ${destinationId}, ${status}, ${sourceVersion}
      WHERE COALESCE((
        SELECT l.status FROM activity_sync_log l
        WHERE l.source_platform = 'hevy' AND l.source_id = ${hevyId} AND l.destination = 'garmin'
        ORDER BY l.id DESC LIMIT 1
      ), '') = ${expected ?? ""}
      RETURNING id`;
    return rows.length > 0;
  }
  const rows = await sql`
    INSERT INTO activity_sync_log (source_platform, source_id, destination, destination_id, status)
    SELECT 'hevy', ${hevyId}, 'garmin', ${destinationId}, ${status}
    WHERE COALESCE((
      SELECT l.status FROM activity_sync_log l
      WHERE l.source_platform = 'hevy' AND l.source_id = ${hevyId} AND l.destination = 'garmin'
      ORDER BY l.id DESC LIMIT 1
    ), '') = ${expected ?? ""}
    RETURNING id`;
  return rows.length > 0;
}

/** The words the list shows for each state. */
export const STATE_WORDS: Record<QueueState, string> = {
  on_garmin: "On Garmin",
  edited: "Edited in Hevy after it synced",
  named: "Named the watch recording",
  marked: "Marked as on Garmin",
  skipped: "Skipped",
  stuck: `Garmin refused it ${MAX_REJECTED_TRIES} times`,
  retrying: "Garmin refused it, trying again",
  matched: "Matched an activity on Garmin",
  before_start: "Before the start date",
  waiting: "Waiting for a watch recording",
  queued: "Uploads on the next sync",
};
