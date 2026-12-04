/**
 * The sync lock (#1281).
 *
 * Two runs that write workouts or activities to Garmin at the same time can both upload one
 * workout, or one can delete an activity the other is about to adopt. So every entry that writes
 * them takes hevy2garmin's lock first: the pipeline's Garmin steps, the manual upload, the
 * per-workout actions, duplicate removal, and the plan push and run enrichment crons. A second run
 * never waits. It is told a sync is running and does nothing.
 *
 * The lock is one row in `app_cache` (`sync_lock:sync`), taken with one conditional upsert, so of
 * two runs starting together exactly one wins. A long run renews it while it works, up to its
 * `maxHoldMs`, so the 5 minute stale period only ends a run that stopped or hangs.
 */
import { appCacheLockBackend, withSyncLock, SYNC_LOCK_KEY, type LockBackend, type SyncLockRun } from "hevy2garmin";
import type { QueryFn } from "./db";

/** What a request answers while another run holds the lock, as hevy2garmin's web app says it. */
export const SYNC_BUSY_MESSAGE = "A sync is already running. Wait for it to finish, or try again in a few minutes.";

/** The pipeline's Garmin steps took at most 6.1 minutes over 30 runs; an hour is far past any. */
export const PIPELINE_MAX_HOLD_MS = 60 * 60_000;

/** A request's own work, bounded by the route's 300 second limit and then some. */
export const REQUEST_MAX_HOLD_MS = 10 * 60_000;

export function syncLockBackend(sql: QueryFn): LockBackend {
  return appCacheLockBackend(sql);
}

/**
 * Run `fn` under the sync lock, or answer `{ ran: false }` without running it when another run
 * holds the lock. An error from `fn` still propagates, after the lock is released.
 */
export function withGarminSyncLock<T>(
  sql: QueryFn,
  fn: () => Promise<T>,
  opts: { maxHoldMs?: number; backend?: LockBackend } = {},
): Promise<SyncLockRun<T>> {
  return withSyncLock(fn, {
    backend: opts.backend ?? syncLockBackend(sql),
    key: SYNC_LOCK_KEY,
    maxHoldMs: opts.maxHoldMs ?? REQUEST_MAX_HOLD_MS,
  });
}

/** What the pipeline's Garmin steps did this run. */
export type PipelineGarminRun = "ran" | "busy" | "lock_error";

/**
 * The pipeline's Garmin steps under the sync lock (#1281). While another run holds it the steps are
 * skipped, which is not a failure: the next run does them. A lock that cannot be taken at all (the
 * database refused the statement) is one failure line, and the steps are skipped too, because
 * running them unlocked is the race the lock exists to stop. `steps` records its own failures.
 */
export async function runPipelineGarminSteps(
  sql: QueryFn,
  steps: () => Promise<void>,
  failures: string[],
  lock: typeof withGarminSyncLock = withGarminSyncLock,
): Promise<PipelineGarminRun> {
  try {
    const run = await lock(sql, steps, { maxHoldMs: PIPELINE_MAX_HOLD_MS });
    if (run.ran) return "ran";
    console.log("[sync] Garmin steps skipped: another sync holds the lock");
    return "busy";
  } catch (e) {
    failures.push(`sync-lock: ${(e as Error).message}`);
    console.error("[sync] sync lock could not be taken, Garmin steps skipped:", (e as Error).message);
    return "lock_error";
  }
}
