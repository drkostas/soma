/**
 * One gym workout through the watch path (#1267 to #1272).
 *
 * The decisions are hevy2garmin's, in the order its own sync makes them, and soma calls them from
 * its own upload step rather than handing the workout to the engine's orchestrator:
 *
 *  1. `mergeIntoWatchActivity` lists the activities around the workout and pairs it with a
 *     recording by overlap, never with one another workout already holds (#1269, #1272). Under
 *     `merge` it pushes the sets into that recording, under `describe` it leaves it alone, and
 *     under `replace` it only reports the match (#1270).
 *  2. For `replace`, `hrForSync` secures the watch's heart rate before anything is deleted, and
 *     refuses when it cannot. Then the sets are merged in place instead, as the engine does.
 *  3. soma's own upload carries the watch's heart rate when it has it, and a replaced recording is
 *     deleted only after that upload landed.
 *
 * What this module adds is soma's side. The watch's heart rate and calories go onto the workout's
 * enrichment row (#1271). A workout soma had already paired with a watch recording is never
 * uploaded beside it, because that is the duplicate the whole path exists to prevent.
 */
import {
  HRBackupError,
  hrForSync,
  mergeIntoWatchActivity,
  type GarminGateway,
  type HrDeps,
  type HrPoint,
  type MergeOutcome,
  type CustomMappings,
  type MergeStore,
  type SetTiming,
  type WatchStrategy,
} from "hevy2garmin";
import type { QueryFn } from "./db";
import type { AthleteProfile } from "./athlete-profile";
import type { UploadCandidate, UploadOutcome } from "./hevy-upload";
import { claimedActivityIds, readWatchHr, recordWatchHr, watchHrBackup } from "./gym-watch";

/**
 * The engine's reason when no activity matched. Compared exactly, and the tests run the real
 * engine, so a change of wording in a later release fails a test instead of quietly turning a
 * "nothing there" into a "try again later".
 */
export const NO_MATCH_REASON = "no matching Garmin activity found";

export interface WatchSyncContext {
  sql: QueryFn;
  gateway: GarminGateway;
  store: MergeStore;
  strategy: WatchStrategy;
  athlete?: AthleteProfile;
  /** soma's own upload of the workout. It must never resolve to one of `excludeActivityIds`. */
  upload: (c: UploadCandidate, excludeActivityIds: string[]) => Promise<UploadOutcome>;
  /** Delete one activity on Garmin and the rows soma derived from it. */
  deleteActivity: (activityId: number) => Promise<{ error: string | null }>;
  /** The user's exercise mappings, so merged sets carry the same names an upload would (#1278). */
  customMappings?: CustomMappings;
  /** The saved set timing, so a merged workout is laid out the way an uploaded one is (#1278). */
  timing?: Partial<SetTiming>;
}

/** The workout in the shape the engine reads, with its Hevy id (the HR backup is keyed on it). */
function engineWorkout(c: UploadCandidate) {
  return {
    ...c.workout,
    id: c.hevyId,
    exercises: (c.workout.exercises ?? []).map((ex) => ({ ...ex, title: ex.title ?? "", sets: ex.sets ?? [] })),
  };
}

/** The heart-rate sources a replace may use: the recording itself, then the durable backup. */
function replaceHrDeps(ctx: WatchSyncContext): HrDeps {
  const backup = watchHrBackup(ctx.sql);
  return {
    fetchActivityFit: ctx.gateway.activityFit ? (id) => ctx.gateway.activityFit!(id) : undefined,
    loadBackup: backup.loadBackup,
    saveBackup: backup.saveBackup,
  };
}

/** The workout now lives on a watch recording: name it, and take the watch's numbers. */
async function finishOnWatch(
  ctx: WatchSyncContext,
  c: UploadCandidate,
  outcome: MergeOutcome,
  reason?: string,
): Promise<UploadOutcome> {
  const activityId = outcome.activityId as number;
  const workout = engineWorkout(c);
  if (c.hevyTitle) {
    try {
      await ctx.gateway.rename(activityId, c.hevyTitle);
    } catch {
      // The name is cosmetic; the sets and the ledger are what matter.
    }
  }
  // Only a watch recording has numbers of its own. On soma's own upload `measured` is null, and
  // reading its FIT back would only return the estimate soma wrote into it.
  if (outcome.measured) {
    const points = await readWatchHr(ctx.gateway, activityId, workout);
    await recordWatchHr(ctx.sql, c.hevyId, points, outcome.measured, workout, ctx.athlete);
  }
  return {
    hevyId: c.hevyId,
    status: outcome.strategy === "describe" ? "described" : "merged",
    activityId,
    ...(reason ? { reason } : {}),
  };
}

/**
 * Settle one workout against whatever the watch recorded.
 *
 * `pairedActivityId` is set for a workout soma already paired with a watch recording by time. For
 * those the recording is the workout's activity, so the only question is whether the sets can be
 * added to it. Anything short of that leaves it as it is (`described`, the description step still
 * writes its notes) or waits for the next run (`deferred`), and never uploads a second copy.
 */
export async function syncWorkoutWithWatch(
  ctx: WatchSyncContext,
  c: UploadCandidate,
  opts: { pairedActivityId?: number | null; mergeOnly?: boolean } = {},
): Promise<UploadOutcome> {
  const workout = engineWorkout(c);
  const paired = opts.pairedActivityId ?? null;
  const claimed = await claimedActivityIds(ctx.sql, c.hevyId);
  const mergeOpts = {
    strategy: ctx.strategy,
    excludeActivityIds: claimed,
    customMappings: ctx.customMappings,
    timing: ctx.timing,
  };

  const outcome = await mergeIntoWatchActivity(ctx.gateway, workout, mergeOpts, { store: ctx.store });
  if (outcome.merged && outcome.activityId != null) return finishOnWatch(ctx, c, outcome);

  // Merge-only (#1281), the engine's rule: inside the grace period the merge is tried at once, and
  // when Garmin has no watch activity for the workout yet, nothing is written and it waits. Keyed
  // on the activity id, not on `merged`: a replace match comes back unmerged with its id set, and
  // goes ahead now, as it would after the grace period.
  if (opts.mergeOnly && outcome.activityId == null) {
    return { hevyId: c.hevyId, status: "deferred", waitingForWatch: true, ...(outcome.reason ? { reason: outcome.reason } : {}) };
  }

  let reason = outcome.reason;
  let replaceId = outcome.replaceWatchActivity && outcome.activityId != null ? outcome.activityId : null;
  let hrPoints: HrPoint[] | null = null;
  // The engine uploads a fresh activity beside a matched recording in two cases only: Garmin
  // dropped the exercise names and the merge was undone, or replace could not secure the heart
  // rate and the merge in place failed too. Any other failed merge adopts the recording.
  let freshUpload = outcome.forceFreshUpload === true;

  if (replaceId != null) {
    try {
      hrPoints = await hrForSync(workout, replaceHrDeps(ctx), { enabled: true, sourceActivityId: replaceId });
    } catch (err) {
      if (!(err instanceof HRBackupError)) throw err;
      // The watch's heart rate could not be secured, so the recording must stay. Merge the sets
      // into it instead: the heart rate stays where it is and only the exercise names are lost.
      const inPlace = await mergeIntoWatchActivity(
        ctx.gateway,
        workout,
        { ...mergeOpts, strategy: "merge" },
        { store: ctx.store },
      );
      if (inPlace.merged && inPlace.activityId != null) return finishOnWatch(ctx, c, inPlace, err.message);
      reason = inPlace.reason ?? err.message;
      replaceId = null;
      freshUpload = true;
    }
  }

  if (paired != null && replaceId == null) {
    if (outcome.activityId == null && reason !== NO_MATCH_REASON) {
      // Garmin could not be asked, or merging is paused after repeated failures: try next run.
      return { hevyId: c.hevyId, status: "deferred", activityId: paired, ...(reason ? { reason } : {}) };
    }
    return { hevyId: c.hevyId, status: "described", activityId: paired, ...(reason ? { reason } : {}) };
  }

  // A recording matched, nothing went into it, and it is not being replaced (the push failed,
  // the workout has no sets, or the recording has no start time).
  if (outcome.activityId != null && replaceId == null) {
    // ⛔ Inside the grace period nothing is uploaded beside the recording. A merge that failed
    // may succeed on a later pass, so the workout waits like one with no recording yet.
    if (opts.mergeOnly) {
      return { hevyId: c.hevyId, status: "deferred", waitingForWatch: true, ...(reason ? { reason } : {}) };
    }
    // After it, the recording is the workout's activity, as the engine's sync adopts it, and
    // the description step still writes its notes.
    if (!freshUpload) {
      return { hevyId: c.hevyId, status: "described", activityId: outcome.activityId, ...(reason ? { reason } : {}) };
    }
  }

  // A matched recording that is not being replaced stays on Garmin, so the upload must not resolve
  // to it, nor to an activity another workout holds.
  const exclude = outcome.activityId != null ? [...claimed, String(outcome.activityId)] : claimed;
  const up = await ctx.upload(hrPoints?.length ? { ...c, hrPoints } : c, exclude);
  const withReason = reason ? { ...up, reason } : up;
  if (replaceId == null || up.status !== "uploaded" || !up.activityId) return withReason;

  // replace: the named upload landed with the watch's heart rate in it, so the recording can go.
  await recordWatchHr(ctx.sql, c.hevyId, hrPoints ?? [], outcome.measured, workout, ctx.athlete);
  const removed = await ctx.deleteActivity(replaceId);
  if (removed.error) {
    return { ...up, reason: `watch activity ${replaceId} could not be deleted: ${removed.error}` };
  }
  return { ...up, status: "replaced" };
}
