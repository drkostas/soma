/**
 * The two queue actions that need Garmin itself (#1279). The others only write the ledger and are
 * in `hevy-garmin-queue`.
 *
 * - `resend` sends a workout soma put on Garmin again, into the same activity, for a workout
 *   edited in Hevy after it synced. hevy2garmin's `resendIntoActivity` does the Garmin part: it
 *   reads the activity by id, pushes the current sets with a backup before and a read-back after,
 *   and renames it. It never uploads, matches by time or deletes, so a resend cannot make a second
 *   activity. soma then writes its own description again, adds any photo the activity is missing,
 *   and repeats the workout's ledger row with the new Hevy version.
 * - `reconcile` looks on Garmin for an activity at a refused workout's start time. It is the look
 *   the hourly time match makes in soma's copy of the activities, made now and on Garmin. An
 *   activity it finds is paired with the workout the way the time match pairs one, and the
 *   workout goes back to the queue, so the next sync settles it (a watch recording gets its sets)
 *   and never uploads it. It never writes to Garmin.
 */
import type { GarminClient } from "garmin-auth";
import { garminGateway, resendIntoActivity, type GarminGateway, type MergeStore } from "hevy2garmin";
import { athleteTz } from "./athlete-tz";
import type { QueryFn } from "./db";
import { redescribeGymActivity } from "./garmin-gym-enrich";
import { loadCustomMappings } from "./garmin-upload-settings";
import { claimedActivityIds, getGarminSyncSettings, somaMergeStore, type GarminSyncSettings } from "./gym-watch";
import {
  appendIfUnchanged,
  CHANGED,
  loadWorkoutState,
  NOT_FOUND,
  refusal,
  type ActionResult,
  type QueueContext,
} from "./hevy-garmin-queue";
import { putWorkoutPhotos } from "./hevy-photos";

export interface RemoteDeps {
  /** The signed-in Garmin client, built only once an action has passed its checks. */
  client: () => Promise<GarminClient>;
  /** The Garmin calls over that client: the engine's own, unless a test passes spies. */
  gateway?: (client: GarminClient) => GarminGateway;
  /** Where a push keeps its backup of the activity's previous sets. */
  store?: MergeStore;
  settings?: GarminSyncSettings;
  /** soma's description for one activity, written again after a resend. */
  describe?: (client: GarminClient, hevyId: string, activityId: number) => Promise<boolean>;
  /** The workout's photos, added to the activity when it is missing any. */
  photos?: (
    client: GarminClient,
    hevyId: string,
    workout: unknown,
    outcome: { status: string; activityId: number },
  ) => Promise<unknown>;
}

/** The workout in the shape the engine reads, as the watch path builds it. */
function engineWorkout(hevyId: string, workout: Record<string, unknown>) {
  const exercises = Array.isArray(workout.exercises) ? (workout.exercises as Array<Record<string, unknown>>) : [];
  return {
    ...workout,
    id: hevyId,
    exercises: exercises.map((ex) => ({ ...ex, title: ex.title ?? "", sets: ex.sets ?? [] })),
  };
}

/** An engine message as the end of a sentence the list shows. */
function sentence(text: string): string {
  const t = text.trim().replace(/[.\s]+$/, "");
  return t ? t[0].toUpperCase() + t.slice(1) + "." : "";
}

/** Send a workout soma put on Garmin again, into the activity it is on. */
export async function resendWorkout(
  sql: QueryFn,
  hevyId: string,
  ctx: QueueContext,
  deps: RemoteDeps,
): Promise<ActionResult> {
  const w = await loadWorkoutState(sql, hevyId, ctx);
  if (!w) return NOT_FOUND;
  const refused = refusal(w, "resend");
  if (refused) return refused;

  const activityId = Number(w.row.latest_activity_id);
  const status = w.row.latest as "sent" | "external";
  const settings = deps.settings ?? (await getGarminSyncSettings(sql));
  const customMappings = await loadCustomMappings(sql);
  const client = await deps.client();
  const gateway = (deps.gateway ?? garminGateway)(client);

  const out = await resendIntoActivity(
    gateway,
    engineWorkout(hevyId, w.workout),
    activityId,
    {
      mergeOptions: { customMappings, timing: settings.timing },
      // Under `describe` the watch's own sets stay, as they did when the workout first synced.
      keepWatchSets: settings.strategy === "describe",
      // The description is soma's own, written below, not the engine's.
      description: false,
      profile: { timezone: athleteTz() },
    },
    { store: deps.store ?? somaMergeStore(sql) },
  );
  if (out.status === "missing") {
    return { ok: false, status: 409, error: `Garmin no longer has activity ${activityId}, so nothing was sent.` };
  }
  if (out.status !== "resent") {
    const why = out.status === "error" ? ` ${sentence(out.error)}` : "";
    return { ok: false, status: 502, error: `Not sent.${why}` };
  }

  // The same kind of row the workout had, now for the version just sent, so it is no longer edited.
  if (!(await appendIfUnchanged(sql, hevyId, status, String(activityId), status, w.row.updated_at))) {
    return { ok: false, status: 409, error: "Sent to Garmin, but the workout changed meanwhile, so it was not recorded. Reload." };
  }
  const describe = deps.describe ?? ((c, id, a) => redescribeGymActivity(sql, c, id, a));
  await describe(client, hevyId, activityId);
  if (settings.photos) {
    const photos = deps.photos ?? ((c, id, raw, o) => putWorkoutPhotos(sql, c, { hevyId: id, raw }, o));
    const outcome = { status: out.syncMethod === "upload" ? "uploaded" : "merged", activityId };
    await photos(client, hevyId, w.workout, outcome).catch(() => null);
  }
  return {
    ok: true,
    state: status === "sent" ? "on_garmin" : "named",
    message: out.setsPushed > 0 ? `sent again, ${out.setsPushed} sets` : "renamed on Garmin, the watch kept its own sets",
  };
}

/** Look on Garmin for a refused workout's activity, and pair the workout with it when found. */
export async function reconcileWorkout(
  sql: QueryFn,
  hevyId: string,
  ctx: QueueContext,
  deps: RemoteDeps,
): Promise<ActionResult> {
  const w = await loadWorkoutState(sql, hevyId, ctx);
  if (!w) return NOT_FOUND;
  const refused = refusal(w, "reconcile");
  if (refused) return refused;
  const start = w.row.start_time;
  if (!start) return { ok: false, status: 409, error: "The workout has no start time to look for." };

  // An activity another workout holds is never this one's, as in the time match and the merge.
  const claimed = await claimedActivityIds(sql, hevyId);
  const client = await deps.client();
  const gateway = (deps.gateway ?? garminGateway)(client);
  const found = await gateway.findExistingActivity(start, claimed);
  if (found == null) {
    return { ok: false, status: 409, error: "Garmin has no activity at this workout's start time, so nothing was changed." };
  }

  if (!(await appendIfUnchanged(sql, hevyId, "unsynced", String(found), w.row.latest))) return CHANGED;
  await sql`
    UPDATE workout_enrichment
    SET garmin_activity_id = ${found}, status = 'uploaded', updated_at = NOW()
    WHERE hevy_id = ${hevyId}`;
  return { ok: true, state: "matched", message: `found on Garmin as activity ${found}` };
}
