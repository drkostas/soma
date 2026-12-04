/**
 * Delete one duplicate Garmin activity: on Garmin Connect first, then its local rows.
 *
 * The duplicate resolver used to run a Python module for this, and that module went with the
 * Python sync pipeline in #187. Every resolve after that removed only the local rows and left the
 * activity on Garmin, where the next ingest found it again (#1265).
 *
 * The local rows (the raw activity and its training load) go only once Garmin no longer has the
 * activity: deleted now, or already gone
 * (a 404). When the Garmin delete fails they stay, so the pair is still listed and can be resolved
 * again, instead of disappearing until the next ingest brings it back.
 */
import { deleteActivity } from "hevy2garmin";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";

export interface DuplicateDeleteResult {
  /** Garmin no longer has the activity. */
  garminDeleted: boolean;
  /** Garmin answered 404, so it was gone before this call. */
  alreadyGone: boolean;
  /** Local garmin_activity_raw rows removed for the activity. */
  dbRowsDeleted: number;
  /** Why the Garmin delete failed, when it did. */
  error: string | null;
}

type DeleteFn = (client: GarminClient, activityId: number) => Promise<void>;

export async function deleteDuplicateActivity(
  sql: QueryFn,
  client: GarminClient,
  activityId: number,
  del: DeleteFn = deleteActivity,
): Promise<DuplicateDeleteResult> {
  let alreadyGone = false;
  try {
    await del(client, activityId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // hevy2garmin's deleteActivity throws "delete activity <id> → <status>" on any other answer.
    if (!/→ 404$/.test(message)) {
      return { garminDeleted: false, alreadyGone: false, dbRowsDeleted: 0, error: message };
    }
    alreadyGone = true;
  }
  const rows = await sql`DELETE FROM garmin_activity_raw WHERE activity_id = ${activityId} RETURNING activity_id`;
  // The load computed from it goes too. The fitness chart sums every training_load row per day,
  // so a row left behind by a deleted activity keeps counting a session Garmin no longer has: a
  // replaced watch recording would count its session twice, beside the upload that replaced it.
  await sql`DELETE FROM training_load WHERE activity_id = ${activityId}`;
  return { garminDeleted: true, alreadyGone, dbRowsDeleted: rows.length, error: null };
}
