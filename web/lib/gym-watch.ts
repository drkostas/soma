/**
 * Gym sessions recorded on a watch as well as in Hevy (#1267).
 *
 * When the watch recorded the session too, Garmin already has an activity for it, with the
 * watch's own heart rate, calories and training effect. Uploading soma's own copy next to it
 * leaves two activities (and two on every service that copies from Garmin). These are the
 * pieces soma's upload step uses instead, all of them hevy2garmin's:
 *
 *  - the grace period (`checkGracePeriod`), so a new workout waits for the watch to sync (#1268),
 *  - the overlap match and the three strategies (`mergeIntoWatchActivity`), so the workout is
 *    paired with the recording by how much of it the recording covers (#1269), and merged into
 *    it, replaces it, or only describes it, as the Hevy-to-Garmin sync rule says (#1270),
 *  - the watch's own heart rate (`extractHrFromFit`, `hrForSync`) and measured values
 *    (`garminMeasured`), for soma's own numbers (#1271),
 *  - and the activities other workouts already hold, which are never matched (#1272).
 */
import {
  DEFAULT_GRACE_MINUTES,
  DEFAULT_WATCH_STRATEGY,
  calcCalories,
  checkGracePeriod,
  extractHrFromFit,
  isWatchStrategy,
  toUtcDate,
  DEFAULT_PROFILE,
  type GarminGateway,
  type GarminMeasured,
  type HrPoint,
  type MergeStore,
  type SetTiming,
  type WatchStrategy,
} from "hevy2garmin";
import type { QueryFn } from "./db";
import type { AthleteProfile } from "./athlete-profile";
import { readPhotosSetting, readSetTiming } from "./garmin-upload-settings";
import { readStartDate } from "./garmin-start-date";

export { DEFAULT_GRACE_MINUTES };

/** The hr_source soma records for heart rate read from the watch's own recording. */
export const WATCH_HR_SOURCE = "watch";

/** What soma does with a gym workout the watch recorded too, and how long it waits for one. */
export interface WatchSettings {
  strategy: WatchStrategy;
  graceMinutes: number;
}

/**
 * The watch settings, from the Hevy-to-Garmin sync rule (`destinations.garmin`).
 *
 * The rule is where the Connections page already keeps what happens to a Hevy workout on its
 * way to Garmin, so the choice lives beside it rather than in a second settings store. A rule
 * without `watch_strategy`, or with a value the engine does not know, gets the engine's default
 * (merge). A rule without a numeric `grace_minutes` gets the engine's default wait (120 minutes).
 */
export async function getWatchSettings(sql: QueryFn): Promise<WatchSettings> {
  const { strategy, graceMinutes } = await getGarminSyncSettings(sql);
  return { strategy, graceMinutes };
}

/** The watch settings, and the rest of what the rule says about the upload (#1278). */
export interface GarminSyncSettings extends WatchSettings {
  /** How long sets and rests are assumed to last, in the engine's names; empty means its defaults. */
  timing: Partial<SetTiming>;
  /** Whether the workout's Hevy photos go up to the activity. */
  photos: boolean;
  /** The day before which no workout is uploaded, `YYYY-MM-DD`, or null for none (#1279). */
  startDate: string | null;
}

/** Everything the Hevy-to-Garmin rule says about the upload, read once. */
export async function getGarminSyncSettings(sql: QueryFn): Promise<GarminSyncSettings> {
  const rows = await sql`
    SELECT destinations->'garmin' AS garmin
    FROM sync_rules
    WHERE source_platform = 'hevy' AND destinations->'garmin' IS NOT NULL
    ORDER BY enabled DESC, priority DESC, id
    LIMIT 1`;
  const g = (rows[0]?.garmin ?? {}) as {
    watch_strategy?: unknown;
    grace_minutes?: unknown;
    set_timing?: unknown;
    photos?: unknown;
    start_date?: unknown;
  };
  const grace = g.grace_minutes;
  return {
    strategy: isWatchStrategy(g.watch_strategy) ? g.watch_strategy : DEFAULT_WATCH_STRATEGY,
    graceMinutes: typeof grace === "number" && Number.isFinite(grace) && grace >= 0 ? grace : DEFAULT_GRACE_MINUTES,
    timing: readSetTiming(g.set_timing),
    photos: readPhotosSetting(g.photos),
    startDate: readStartDate(g.start_date),
  };
}

/**
 * Garmin activities that already belong to a workout other than `exceptHevyId` (#1272).
 *
 * Two sources, because each misses something the other has: the pairing on workout_enrichment
 * (which also holds activities matched by time, never uploaded by soma) and the upload ledger
 * (which holds what soma sent even when the pairing was later cleared).
 */
export async function claimedActivityIds(sql: QueryFn, exceptHevyId: string): Promise<string[]> {
  const rows = await sql`
    SELECT garmin_activity_id::text AS id FROM workout_enrichment
    WHERE garmin_activity_id IS NOT NULL AND hevy_id <> ${exceptHevyId}
    UNION
    SELECT destination_id AS id FROM activity_sync_log
    WHERE source_platform = 'hevy' AND destination = 'garmin' AND destination_id IS NOT NULL
      AND status IN ('sent', 'external') AND source_id <> ${exceptHevyId}`;
  return rows.map((r) => String(r.id)).filter((id) => id && id !== "null");
}

/** Whether a new workout should still wait for the watch, on an unattended run. */
export function waitsForWatch(
  workout: { end_time?: unknown },
  graceMinutes: number = DEFAULT_GRACE_MINUTES,
  now: Date = new Date(),
): boolean {
  return checkGracePeriod(workout, graceMinutes, now).withinGrace;
}

/**
 * The engine's merge bookkeeping in soma's app_cache: the activity's sets taken before a merge,
 * so a merge that fails or is interrupted can be put back on a later run, and the count of
 * consecutive failed pushes, which stops merging after three. Same keys as hevy2garmin's own
 * web app, so the two read each other's entries.
 */
export function somaMergeStore(sql: QueryFn): MergeStore {
  const backupKey = (activityId: number) => `merge_backup_${activityId}`;
  const FAILURES_KEY = "merge_consecutive_failures";
  return {
    async loadMergeBackup(activityId) {
      const rows = await sql`SELECT value FROM app_cache WHERE key = ${backupKey(activityId)} LIMIT 1`;
      const v = rows[0]?.value;
      return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
    },
    async saveMergeBackup(activityId, sets) {
      await sql`
        INSERT INTO app_cache (key, value, updated_at) VALUES (${backupKey(activityId)}, ${JSON.stringify(sets)}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    },
    async clearMergeBackup(activityId) {
      await sql`DELETE FROM app_cache WHERE key = ${backupKey(activityId)}`;
    },
    async loadMergeFailures() {
      const rows = await sql`SELECT value FROM app_cache WHERE key = ${FAILURES_KEY} LIMIT 1`;
      const n = Number(rows[0]?.value);
      return Number.isFinite(n) ? n : 0;
    },
    async saveMergeFailures(count) {
      await sql`
        INSERT INTO app_cache (key, value, updated_at) VALUES (${FAILURES_KEY}, ${JSON.stringify(count)}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    },
  };
}

/**
 * The durable copy of the watch's heart rate a replace needs before it may delete the watch's
 * activity (`hrForSync` refuses to go on without one). Kept in app_cache under the workout, as
 * seconds from the workout's start.
 */
export function watchHrBackup(sql: QueryFn) {
  const key = (hevyId: string) => `watch_hr_backup_${hevyId}`;
  return {
    async saveBackup(hevyId: string, samples: HrPoint[]): Promise<void> {
      await sql`
        INSERT INTO app_cache (key, value, updated_at) VALUES (${key(hevyId)}, ${JSON.stringify({ samples })}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    },
    async loadBackup(hevyId: string): Promise<HrPoint[] | null> {
      const rows = await sql`SELECT value FROM app_cache WHERE key = ${key(hevyId)} LIMIT 1`;
      const samples = (rows[0]?.value as { samples?: unknown } | undefined)?.samples;
      if (!Array.isArray(samples)) return null;
      const out = samples.filter(
        (s): s is HrPoint => !!s && typeof s === "object" && Number.isFinite((s as HrPoint).time) && Number((s as HrPoint).hr) > 0,
      );
      return out.length ? out : null;
    },
  };
}

/** The watch recording's own heart rate inside the workout's window, or nothing. */
export async function readWatchHr(
  gateway: Pick<GarminGateway, "activityFit">,
  activityId: number,
  workout: { start_time?: string | null; end_time?: string | null },
): Promise<HrPoint[]> {
  if (!gateway.activityFit) return [];
  const start = toUtcDate(workout.start_time ?? "");
  const end = toUtcDate(workout.end_time ?? "");
  if (!start || !end) return [];
  try {
    const fit = await gateway.activityFit(activityId);
    return fit ? extractHrFromFit(fit, start, end) : [];
  } catch {
    return [];
  }
}

/** The spacing of the stored series, in seconds. */
export const WATCH_SAMPLE_SECONDS = 10;

/**
 * The watch's readings on an even grid, one value per WATCH_SAMPLE_SECONDS from the start.
 *
 * `hr_samples` is a bare list that its readers spread evenly over the workout (the description
 * lays it across the sets that way), while a watch records at uneven intervals. So each slot holds
 * the mean of the readings inside it, and an empty slot repeats the one before it.
 */
export function evenWatchSamples(points: HrPoint[], durationS: number | null): number[] {
  const valid = points.filter((p) => Number.isFinite(p.time) && p.time >= 0 && p.hr > 0);
  if (!valid.length) return [];
  const span = durationS && durationS > 0 ? durationS : Math.max(...valid.map((p) => p.time));
  const slots = Math.max(1, Math.ceil(span / WATCH_SAMPLE_SECONDS));
  const sums = new Array<number>(slots).fill(0);
  const counts = new Array<number>(slots).fill(0);
  for (const p of valid) {
    const i = Math.min(slots - 1, Math.floor(p.time / WATCH_SAMPLE_SECONDS));
    sums[i] += p.hr;
    counts[i] += 1;
  }
  const out: number[] = [];
  // Slots before the first reading take the first reading's value.
  const first = counts.findIndex((c) => c > 0);
  let last = Math.round(sums[first] / counts[first]);
  for (let i = 0; i < slots; i++) {
    if (counts[i]) last = Math.round(sums[i] / counts[i]);
    out.push(last);
  }
  return out;
}

/** avg, max and min of a heart-rate series, rounded as the enrichment rounds them. */
function hrStats(bpm: number[]) {
  if (!bpm.length) return { avg: null, max: null, min: null };
  return {
    avg: Math.round(bpm.reduce((s, v) => s + v, 0) / bpm.length),
    max: Math.max(...bpm),
    min: Math.min(...bpm),
  };
}

/**
 * Write the watch's heart rate and calories onto the workout's enrichment row (#1271).
 *
 * The enrichment otherwise holds Garmin's all-day readings, about one every two minutes, and
 * calories estimated from them. With a watch recording soma has the watch's own series and the
 * calories it measured, so those replace them, and `hr_source = 'watch'` keeps the enrichment's
 * later passes from putting the coarser readings back (`selectToEnrich`). avg and max come from
 * every reading, the stored series from the even grid above.
 *
 * Garmin's measured calories win when present. Without them the calories are estimated from the
 * watch's series, which is still better than the estimate from the all-day readings.
 */
export async function recordWatchHr(
  sql: QueryFn,
  hevyId: string,
  points: HrPoint[],
  measured: GarminMeasured | null | undefined,
  workout: { start_time?: string | null; end_time?: string | null },
  athlete?: AthleteProfile,
): Promise<boolean> {
  const bpm = points.map((p) => p.hr).filter((h) => h > 0);
  if (!bpm.length) return false;
  const stats = hrStats(bpm);
  const start = toUtcDate(workout.start_time ?? "");
  const end = toUtcDate(workout.end_time ?? "");
  const durationS = start && end ? (end.getTime() - start.getTime()) / 1000 : null;
  const series = evenWatchSamples(points, durationS);
  const estimate =
    durationS && start
      ? calcCalories(bpm, durationS, start.getUTCFullYear(), {
          ...DEFAULT_PROFILE,
          ...(athlete ? { weightKg: athlete.weightKg, birthYear: athlete.birthYear, vo2max: athlete.vo2max } : {}),
        })
      : null;
  const calories = measured?.calories ?? estimate;
  await sql`
    UPDATE workout_enrichment
    SET hr_source = ${WATCH_HR_SOURCE}, hr_samples = ${JSON.stringify(series)}::jsonb, hr_sample_count = ${series.length},
        avg_hr = ${measured?.avgHr ?? stats.avg}, max_hr = ${measured?.maxHr ?? stats.max}, min_hr = ${stats.min},
        calories = ${calories}, updated_at = NOW()
    WHERE hevy_id = ${hevyId}`;
  return true;
}
