/**
 * The workout's Hevy photos on the Garmin activity it landed on (#1278), through hevy2garmin's
 * photo step (hevy2garmin#237, moved into the engine in 0.18.0).
 *
 * Runs after an outcome is recorded, so a photo can never hold up or undo the workout itself.
 * The engine fetches only Hevy's own photo hosts over https, never follows a redirect, skips
 * videos and anything over 15 MB, records each photo in `synced_media` so a later run adds only
 * what is new, and never throws. A photo that fails is logged and tried on the next run.
 */
import { uploadActivityImage, type GarminClient } from "garmin-auth";
import { imageMediaUrls, sqlPhotoStore, syncWorkoutPhotos, type PhotoSyncSummary } from "hevy2garmin";
import type { QueryFn } from "./db";
import { ensureSyncedMediaTable } from "./garmin-upload-settings";

/** The outcomes that end on a Garmin activity holding this workout: soma's upload, or the watch's. */
const ON_AN_ACTIVITY = new Set(["uploaded", "merged", "replaced", "described"]);

/** The activity a workout's photos belong on after this outcome, or null for none. */
export function photoTarget(outcome: { status: string; activityId?: number | null }): number | null {
  if (!ON_AN_ACTIVITY.has(outcome.status)) return null;
  const id = Number(outcome.activityId);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export interface WorkoutPhotoDeps {
  upload?: typeof uploadActivityImage;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

/** Put the workout's photos on the activity, or do nothing when it has none or the outcome has no activity. Never throws. */
export async function putWorkoutPhotos(
  sql: QueryFn,
  client: GarminClient,
  workout: { hevyId: string; raw: unknown },
  outcome: { status: string; activityId?: number | null },
  deps: WorkoutPhotoDeps = {},
): Promise<PhotoSyncSummary | null> {
  const activityId = photoTarget(outcome);
  if (activityId == null) return null;
  // Most workouts have no photo; those never touch the database or Garmin.
  if (imageMediaUrls(workout.raw).length === 0) return null;
  await ensureSyncedMediaTable(sql);
  return syncWorkoutPhotos({
    store: sqlPhotoStore(sql),
    hevyId: workout.hevyId,
    activityId,
    workout: workout.raw,
    client: async () => client,
    upload: deps.upload ?? uploadActivityImage,
    fetchImpl: deps.fetchImpl,
    log: deps.log,
  });
}
