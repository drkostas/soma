/**
 * Staged watch merges (#1281): hevy2garmin's staged webhook sync, run from soma's own pipeline.
 *
 * A Hevy workout reaches soma when it is saved, and the watch's recording of the same session
 * reaches Garmin when the watch next syncs, usually some minutes later. A pass in between finds no
 * recording, and the workout waits. Rather than leave it to the next hourly run, the run that left
 * it waiting checks again 5, 15 and 25 minutes later (hevy2garmin's `WEBHOOK_*` settings and
 * defaults). Each pass pulls Hevy and runs the upload step under the sync lock, and the passes stop
 * as soon as nothing is waiting. Inside the grace period the upload step only merges, so a staged
 * pass never uploads a workout beside a recording that is still on its way; after it, the upload
 * step uploads as before.
 *
 * The Hevy webhook starts the same pipeline, so a workout saved in Hevy is merged within minutes of
 * its watch recording reaching Garmin.
 */
import {
  runStagedSync,
  webhookRetryConfig,
  type StagedSyncEnd,
  type StagedSyncLog,
  type WebhookRetryConfig,
} from "hevy2garmin";
import { ledgerStatusFor, type UploadRunResult } from "./hevy-upload";
import type { QueryFn } from "./db";
import { withGarminSyncLock } from "./sync-lock";

/** The workouts a pass left waiting for their watch recording. */
export function waitingForWatch(run: Pick<UploadRunResult, "outcomes">): string[] {
  return run.outcomes.filter((o) => o.status === "deferred" && o.waitingForWatch).map((o) => o.hevyId);
}

/** Whether a run checks again for the workouts it left waiting. `SOMA_STAGED_MERGE=off` turns it off. */
export function stagedMergeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.SOMA_STAGED_MERGE !== "off";
}

/** The pipeline's own steps one staged pass runs. */
export interface StagedPassSteps {
  /** Pull new Hevy workouts and enrich them, so a workout saved since the run is offered too. */
  pullHevy(): Promise<unknown>;
  /** The upload step, which inside the grace period only merges. */
  upload(): Promise<Pick<UploadRunResult, "outcomes">>;
  /** Describe the new activities and send the notifications, after a pass that put one on Garmin. */
  afterLanding(): Promise<unknown>;
}

/** One staged pass under the sync lock, or null without running when another run holds it. */
export function lockedStagedPass(
  sql: QueryFn,
  steps: StagedPassSteps,
  lock: typeof withGarminSyncLock = withGarminSyncLock,
): () => Promise<Pick<UploadRunResult, "outcomes"> | null> {
  return async () => {
    const run = await lock(sql, async () => {
      await steps.pullHevy();
      const up = await steps.upload();
      if (up.outcomes.some((o) => ledgerStatusFor(o.status) !== null)) await steps.afterLanding();
      return up;
    });
    return run.ran ? run.value : null;
  };
}

/**
 * A wait that keeps the process alive. The engine's default timer is unref'd, which is right for
 * a long-running server, but the pipeline is a script that ends when nothing holds it open: with
 * that timer it would exit during the first wait and drop every staged pass without a word.
 */
export const heldSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The runner's lines in the sync log's own form ("[sync] staged attempt 1/3: ..."). */
export const stagedLog: StagedSyncLog = {
  info: (line) => console.log(`[sync] ${line.replace(/^\[webhook\] /, "staged ")}`),
  warn: (line) => console.warn(`[sync] ${line.replace(/^\[webhook\] /, "staged ")}`),
  error: (line) => console.error(`[sync] ${line.replace(/^\[webhook\] /, "staged ")}`),
};

export interface StagedMergeDeps {
  /** One pass under the sync lock: pull Hevy, then the upload step. Null when the lock was busy. */
  pass(): Promise<Pick<UploadRunResult, "outcomes"> | null>;
  config?: WebhookRetryConfig;
  sleep?: (ms: number) => Promise<void>;
  log?: StagedSyncLog;
}

/**
 * Check again for the recordings of the workouts `first` left waiting. Null when nothing waited,
 * so nothing was staged. Never rejects: a pass that throws is retried at the next attempt.
 *
 * The engine asks for an upload on its last attempt (`mergeOnly: false`). soma does not take it:
 * every pass runs the ordinary upload step, and its grace rule decides (#1267). Inside the grace
 * period a workout only merges; once the period has passed, a pass uploads it as the hourly run
 * would. With the default 120 minutes every pass is inside it.
 */
export async function stageWatchMerges(
  first: Pick<UploadRunResult, "outcomes"> | null,
  deps: StagedMergeDeps,
): Promise<StagedSyncEnd | null> {
  if (!first || waitingForWatch(first).length === 0) return null;
  // Every workout that waited at some point, so a pass that ends one in an error says so.
  const staged = new Set(waitingForWatch(first));
  return runStagedSync(deps.config ?? webhookRetryConfig(), {
    sleep: deps.sleep ?? heldSleep,
    log: deps.log ?? stagedLog,
    attempt: async () => {
      const run = await deps.pass();
      if (!run) return { busy: true };
      const waiting = waitingForWatch(run);
      for (const id of waiting) staged.add(id);
      if (waiting.length) return { busy: false, result: { status: "merge_pending", workout: { hevy_id: waiting[0] } } };
      // Nothing waits any more, but a workout that waited may have ended in an error rather than
      // on Garmin. The run ends either way (the hourly run tries it again), and the log names it.
      const failed = run.outcomes.find((o) => staged.has(o.hevyId) && (o.status === "error" || o.status === "rejected"));
      return {
        busy: false,
        result: failed ? { status: failed.status, workout: { hevy_id: failed.hevyId } } : { status: "synced", workout: null },
      };
    },
  });
}
