/**
 * Hevy→Garmin FIT upload — TS port of activity_replacer.process_workout +
 * pipeline._upload_enriched_to_garmin. Stage 2 phase 2 (#184).
 *
 * WARNING: uploadFit CREATES a real Garmin activity (non-idempotent) that
 * facterino forwards to Strava. Duplicate uploads = duplicate Strava activities.
 * Three dedup layers guard against that, ALL must hold before an upload:
 *   1. populateGarminIds() sets matched workouts to status='uploaded' first, so
 *      anything already on Garmin is excluded by the status='enriched' filter.
 *   2. activity_sync_log is an append-only ledger of what was sent to Garmin;
 *      workouts already logged as sent/external are excluded.
 *   3. Garmin itself returns 409 on a duplicate FIT; that is caught and matched
 *      via populateGarminIds instead of creating a duplicate.
 *
 * Wired into the sync pipeline (web/scripts/sync-pipeline.mts) so newly-enriched
 * workouts upload automatically; the three dedup layers above make that safe. It is
 * also exposed as a manual, dry-run-default route (api/cron/hevy-upload) for inspection.
 */
import {
  generateFit,
  isWithinSyncWindow,
  parseStartDate,
  GarminUploadRejected,
  garminGateway,
  type GarminGateway,
  type CustomMappings,
  type HrPoint,
  type HrSample,
  type SetTiming,
} from "hevy2garmin";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";
import { populateGarminIds } from "./hevy-match";
import { getAthleteProfile, type AthleteProfile } from "./athlete-profile";
import type { HevyWorkout } from "./hevy-types";
import { getGarminSyncSettings, somaMergeStore, waitsForWatch } from "./gym-watch";
import { loadCustomMappings } from "./garmin-upload-settings";
import { putWorkoutPhotos } from "./hevy-photos";
import { hevyVersion, sourceVersionColumn } from "./sync-log-version";
import { athleteTz } from "./athlete-tz";
import { NO_MATCH_REASON, syncWorkoutWithWatch, type WatchSyncContext } from "./watch-sync";
import { deleteDuplicateActivity } from "./duplicate-delete";

export interface UploadCandidate {
  hevyId: string;
  hevyTitle: string | null;
  /** The raw Hevy workout this candidate was built from. */
  workout: HevyWorkout;
  hrSamples: number[];
  /** The watch's own per-second heart rate, embedded instead of hrSamples when present (#1271). */
  hrPoints?: HrPoint[] | null;
  hrSource: string;
  workoutDate: string | null;
  /** training_load.details.raw_load for this workout, when computed (hevy2garmin#523). */
  strengthLoad?: { load_value: number } | null;
}

/**
 * Pure dedup predicate: a workout may be uploaded only if its enrichment status
 * is exactly 'enriched' (not yet matched/uploaded) AND it is not already in the
 * sent ledger. Mirrors the SQL filter in _upload_enriched_to_garmin.
 */
export function isUploadCandidate(status: string, hevyId: string, alreadySent: Set<string>): boolean {
  return status === "enriched" && !alreadySent.has(hevyId);
}

/** Filter a list of enrichment rows to the upload candidates (pure). */
export function filterUploadCandidates(
  rows: Array<{ hevy_id: string; status: string }>,
  alreadySent: Set<string>,
): string[] {
  return rows.filter((r) => isUploadCandidate(r.status, r.hevy_id, alreadySent)).map((r) => r.hevy_id);
}

/** Load the set of hevy_ids already logged as sent/external to Garmin. */
export async function loadSentToGarmin(sql: QueryFn): Promise<Set<string>> {
  const rows = await sql`
    SELECT DISTINCT source_id FROM activity_sync_log
    WHERE source_platform = 'hevy' AND destination = 'garmin' AND status IN ('sent', 'external')`;
  return new Set(rows.map((r) => r.source_id));
}

/**
 * The ledger statuses that keep a workout out of the upload queue when they are its NEWEST row
 * for Garmin (#1279). `sent` and `external` are on Garmin, `rejected` is where soma gave up, and
 * `skipped` and `manual` are the user's. `retry` and `unsynced` (the user put it back) leave it in.
 * The two queries below spell the list out, and a test holds them to it.
 */
export const SETTLED_STATUSES = ["sent", "external", "rejected", "skipped", "manual"] as const;

/**
 * Append a row to the activity_sync_log ledger. Mirrors log_activity_sync. `sourceVersion` is the
 * workout's Hevy `updated_at`, kept on the rows that put it on Garmin so a later edit shows (#1279).
 */
export async function logActivitySync(
  sql: QueryFn,
  o: {
    sourceId: string;
    destination: string;
    destinationId?: string | null;
    ruleId?: number | null;
    status?: string;
    error?: string | null;
    sourceVersion?: string | null;
  },
): Promise<void> {
  if (o.sourceVersion && (await sourceVersionColumn(sql))) {
    await sql`
      INSERT INTO activity_sync_log (source_platform, source_id, destination, destination_id, rule_id, status, error_message, source_version)
      VALUES ('hevy', ${o.sourceId}, ${o.destination}, ${o.destinationId ?? null}, ${o.ruleId ?? null}, ${o.status ?? "sent"}, ${o.error ?? null}, ${o.sourceVersion})`;
    return;
  }
  await sql`
    INSERT INTO activity_sync_log (source_platform, source_id, destination, destination_id, rule_id, status, error_message)
    VALUES ('hevy', ${o.sourceId}, ${o.destination}, ${o.destinationId ?? null}, ${o.ruleId ?? null}, ${o.status ?? "sent"}, ${o.error ?? null})`;
}

/**
 * Select the workouts eligible for upload: enriched, joined to their raw Hevy
 * workout, and NOT already sent to Garmin. Uses status='enriched' (layer 1: the
 * matcher demotes already-on-Garmin rows to 'uploaded') AND the ledger (layer 2).
 */
export async function getWorkoutsToUpload(sql: QueryFn): Promise<UploadCandidate[]> {
  const rows = await sql`
    SELECT we.hevy_id, we.hevy_title, h.raw_json, we.hr_samples, we.hr_source, we.workout_date,
           (SELECT (tl.details->>'raw_load')::float FROM training_load tl
             WHERE tl.hevy_id = we.hevy_id AND tl.source = 'hevy' ORDER BY tl.computed_at DESC LIMIT 1) AS raw_load
    FROM workout_enrichment we
    JOIN hevy_raw_data h ON h.hevy_id = we.hevy_id AND h.endpoint_name = 'workout'
    WHERE we.status = 'enriched'
      AND COALESCE((
        SELECT l.status FROM activity_sync_log l
        WHERE l.source_platform = 'hevy' AND l.source_id = we.hevy_id AND l.destination = 'garmin'
        ORDER BY l.id DESC LIMIT 1
      ), '') NOT IN ('sent', 'external', 'rejected', 'skipped', 'manual')
    ORDER BY we.workout_date DESC`;
  return rows.map((r) => ({
    hevyId: r.hevy_id,
    hevyTitle: r.hevy_title,
    workout: typeof r.raw_json === "string" ? JSON.parse(r.raw_json) : r.raw_json,
    hrSamples: typeof r.hr_samples === "string" ? JSON.parse(r.hr_samples) : (r.hr_samples ?? []),
    hrSource: r.hr_source ?? "unknown",
    workoutDate: r.workout_date ? String(r.workout_date) : null,
    strengthLoad: r.raw_load != null ? { load_value: Number(r.raw_load) } : null,
  }));
}

/** A workout soma paired with a watch recording by time, with the recording's activity id. */
export interface WatchPairedCandidate extends UploadCandidate {
  pairedActivityId: number;
}

/** How far back a workout paired with a watch recording is still offered to the merge. */
export const WATCH_PAIRED_DAYS = 7;

/**
 * Workouts already on Garmin as a watch recording that soma has not settled yet (#1269).
 *
 * `populateGarminIds` pairs a workout with the nearest strength activity, and a watch recording is
 * one, so a session recorded on both never reaches `getWorkoutsToUpload`. That pairing is what
 * keeps it from being uploaded twice, and until now it was also all that happened: the recording
 * kept "Strength" and no sets. These are the pairs whose activity is a watch recording
 * (`manufacturer` other than soma's own DEVELOPMENT uploads) with no Hevy-to-Garmin ledger row,
 * from the last WATCH_PAIRED_DAYS days, so the years of pairs made before the ledger existed
 * stay as they are.
 */
export async function getWatchPairedWorkouts(sql: QueryFn, now: Date = new Date()): Promise<WatchPairedCandidate[]> {
  const since = new Date(now.getTime() - WATCH_PAIRED_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rows = await sql`
    SELECT we.hevy_id, we.hevy_title, h.raw_json, we.hr_samples, we.hr_source, we.workout_date, we.garmin_activity_id,
           (SELECT (tl.details->>'raw_load')::float FROM training_load tl
             WHERE tl.hevy_id = we.hevy_id AND tl.source = 'hevy' ORDER BY tl.computed_at DESC LIMIT 1) AS raw_load
    FROM workout_enrichment we
    JOIN hevy_raw_data h ON h.hevy_id = we.hevy_id AND h.endpoint_name = 'workout'
    JOIN garmin_activity_raw g ON g.activity_id = we.garmin_activity_id AND g.endpoint_name = 'summary'
    WHERE we.status = 'uploaded'
      AND we.workout_date >= ${since}
      AND COALESCE(g.raw_json->>'manufacturer', '') NOT IN ('', 'DEVELOPMENT')
      AND COALESCE((
        SELECT l.status FROM activity_sync_log l
        WHERE l.source_platform = 'hevy' AND l.source_id = we.hevy_id AND l.destination = 'garmin'
        ORDER BY l.id DESC LIMIT 1
      ), '') NOT IN ('sent', 'external', 'rejected', 'skipped', 'manual')
    ORDER BY we.workout_date DESC`;
  return rows.map((r) => ({
    hevyId: r.hevy_id,
    hevyTitle: r.hevy_title,
    workout: typeof r.raw_json === "string" ? JSON.parse(r.raw_json) : r.raw_json,
    hrSamples: typeof r.hr_samples === "string" ? JSON.parse(r.hr_samples) : (r.hr_samples ?? []),
    hrSource: r.hr_source ?? "unknown",
    workoutDate: r.workout_date ? String(r.workout_date) : null,
    strengthLoad: r.raw_load != null ? { load_value: Number(r.raw_load) } : null,
    pairedActivityId: Number(r.garmin_activity_id),
  }));
}

/**
 * The factor that puts soma's gym load on Garmin's scale (soma#991).
 *
 * The two numbers are both called training load and are not the same quantity.
 * banister's computeStrengthLoad produces sRPE, session RPE times minutes, on an
 * arbitrary scale: for these sessions it runs 382 / 477 / 665 at the quartiles
 * with a maximum of 1954 (n=340). Garmin's activityTrainingLoad is an oxygen-debt
 * number: for the runs it computes one for it runs 59 / 99 / 153 with a maximum
 * of 416 (n=108). Writing the sRPE number unchanged would put an ordinary gym
 * session above every run ever recorded, and Garmin's acute load and training
 * status are fed by it.
 *
 * No conversion can be fitted, because Garmin computes no load at all for strength
 * work: of the 86 strength summaries on the account, every one has an empty
 * activityTrainingLoad, so there is no pair of values to regress. What is left is
 * to align the distributions, and 0.21 is the ratio of the two medians (99.1 /
 * 476.9). It maps the gym quartiles to 80 / 100 / 140 and the hardest session to
 * 410, which sits beside the hardest run at 416.
 *
 * It is one constant on purpose. HEVY2GARMIN_TRAINING_LOAD_SCALE overrides it, and
 * 0 turns the write off entirely.
 */
export const GARMIN_LOAD_SCALE = 0.21;

/** The scale in force, falling back to the default rather than writing nonsense. */
export function trainingLoadScale(env: Record<string, string | undefined> = process.env): number {
  const raw = env.HEVY2GARMIN_TRAINING_LOAD_SCALE;
  if (raw === undefined || raw.trim() === "") return GARMIN_LOAD_SCALE;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : GARMIN_LOAD_SCALE;
}

/**
 * The load written into the FIT session as training_load_peak (hevy2garmin#523),
 * scaled per the constant above. Rounded, because Garmin shows a whole number.
 *
 * A session that rounds to 0 is not written: the field is optional and an explicit
 * zero reads as a measurement, not as an absence.
 *
 * Safe against the PMC only because soma#990 landed first. The activity this
 * creates comes back through backfillLoadFromHistory on the next sync, and if
 * Garmin does echo the load back, computeActivityLoad would read it and write a
 * second training_load row for a session that already has one. The exclusion added
 * in soma#990 is what stops that.
 */
export function trainingLoadForUpload(
  load: { load_value: number } | null | undefined,
  env: Record<string, string | undefined> = process.env,
): number | undefined {
  const scale = trainingLoadScale(env);
  if (scale <= 0) return undefined;
  const v = Number(load?.load_value);
  if (!(v > 0)) return undefined;
  const scaled = Math.round(v * scale);
  return scaled > 0 ? scaled : undefined;
}

/**
 * What happened to one workout. `merged`, `described` and `replaced` are the watch outcomes
 * (#1267): the workout went into the activity the watch recorded, only described it, or replaced
 * it with soma's own upload. `deferred` is a workout that waits for its watch, or for Garmin.
 */
export interface UploadOutcome {
  hevyId: string;
  status: "uploaded" | "rejected" | "error" | "deferred" | "merged" | "described" | "replaced";
  activityId?: number | null;
  error?: string;
  /** Why a watch merge did not happen, when one was tried. */
  reason?: string;
  /** Deferred inside the grace period because Garmin has no watch activity for it yet (#1281). */
  waitingForWatch?: boolean;
  /** The workout's Hevy photos put on the activity, and those left for a later run (#1278). */
  photos?: { uploaded: number; skipped: number };
}

/**
 * How many runs a workout Garmin has refused is offered again before soma gives up on it.
 *
 * hevy2garmin 0.9 throws GarminUploadRejected when Garmin answers 200 with failures and no
 * activity. Before 0.9 that answer came back as a success with no activity id and was logged
 * as `sent`, so a refused workout looked uploaded. A refusal can be passing (Garmin's import
 * queue) or permanent (a FIT it will never accept), so it is retried on the next runs and then
 * recorded as `rejected`, which takes it out of the upload queue and shows on /connections.
 */
export const MAX_REJECTED_TRIES = 3;

/** The ledger status for a refusal, given how many earlier refusals are already logged. */
export function rejectionLogStatus(earlierRefusals: number): "retry" | "rejected" {
  return earlierRefusals + 1 >= MAX_REJECTED_TRIES ? "rejected" : "retry";
}

/** What the user's settings add to a FIT, beside the athlete's profile (#1278). */
export interface FitSettings {
  /** The user's exercise mappings, ahead of the built-in tables. */
  custom?: CustomMappings;
  /** The saved set timing; a field left out keeps the engine's default. */
  timing?: Partial<SetTiming>;
}

/**
 * Generate a FIT for one workout and upload it to Garmin, then rename. Side-effectful.
 *
 * Both calls go through `garmin`, a gateway whose limiter spaces them and backs off when Garmin
 * says to slow down. A run passes its own gateway, so its uploads share one limiter with every
 * other call it makes (#1281). Alone, a call gets a gateway of its own.
 */
export async function processWorkout(
  client: GarminClient,
  c: UploadCandidate,
  athlete?: AthleteProfile,
  excludeActivityIds?: Array<number | string> | null,
  settings: FitSettings = {},
  garmin: Pick<GarminGateway, "upload" | "rename"> = garminGateway(client),
): Promise<UploadOutcome> {
  try {
    // The athlete's time zone stamps local_timestamp into the FIT, so Garmin forwards the
    // correct local time to Strava. It is soma's one time zone setting (SOMA_TZ, or the app's
    // default), the same one every day boundary in soma uses (#1278).
    // hevy2garmin's generateFit requires an exercises array whose entries carry a title and a
    // sets array; a stored workout can be missing any of the three, and passing that through
    // used to reach the FIT writer untyped.
    const workout = {
      ...c.workout,
      exercises: (c.workout.exercises ?? []).map((ex) => ({
        ...ex,
        title: ex.title ?? "",
        sets: ex.sets ?? [],
      })),
    };
    const hr: HrSample[] = c.hrPoints?.length ? c.hrPoints : c.hrSamples;
    const { fit } = generateFit(workout, hr.length ? hr : null, {
      profile: {
        timezone: athleteTz(),
        ...settings.timing,
        // Only the three calorie fields, and only as a set. Omitted when the caller has no
        // profile, which leaves generateFit on its own defaults exactly as before (soma#986).
        ...(athlete
          ? { weightKg: athlete.weightKg, birthYear: athlete.birthYear, vo2max: athlete.vo2max }
          : {}),
      },
      trainingLoad: trainingLoadForUpload(c.strengthLoad),
      ...(settings.custom && Object.keys(settings.custom).length ? { custom: settings.custom } : {}),
    });
    const start = c.workout?.start_time;
    // Activities other workouts hold (and a watch copy being replaced) are never what this upload
    // resolves to, or the rename and the ledger would land on the wrong activity (#1272).
    const { activityId } = await garmin.upload(fit, start, excludeActivityIds?.length ? excludeActivityIds : null);
    if (c.hevyTitle && activityId) {
      try { await garmin.rename(activityId, c.hevyTitle); } catch { /* rename is best-effort */ }
    }
    return { hevyId: c.hevyId, status: "uploaded", activityId: activityId ?? null };
  } catch (e) {
    const status = e instanceof GarminUploadRejected ? "rejected" : "error";
    return { hevyId: c.hevyId, status, error: (e as Error).message };
  }
}

export interface UploadRunResult {
  candidates: number;
  /** Workouts left out because they started before the rule's start date (#1279). */
  beforeStartDate: number;
  /** Workouts already paired with a watch recording, offered to the merge this run. */
  onWatch: number;
  uploaded: number;
  matchedAfter: number;
  claimsCleared: number;
  outcomes: UploadOutcome[];
}

/** The ledger status an outcome is recorded with, or null when it records nothing. */
export function ledgerStatusFor(status: UploadOutcome["status"]): "sent" | "external" | null {
  if (status === "uploaded" || status === "merged" || status === "replaced") return "sent";
  // The recording is the user's and soma only named it: on Garmin, but not soma's upload.
  if (status === "described") return "external";
  return null;
}

/** Record what happened to one workout: the ledger, and the workout's pairing. */
async function recordOutcome(sql: QueryFn, c: UploadCandidate, outcome: UploadOutcome): Promise<void> {
  if (outcome.status === "rejected") {
    // Counted since the user last put the workout back in the queue (#1279), so a Retry gets the
    // full number of tries again rather than one.
    const earlier = await sql`
      SELECT count(*)::int AS n FROM activity_sync_log r
      WHERE r.source_platform = 'hevy' AND r.source_id = ${c.hevyId} AND r.destination = 'garmin'
        AND r.status = 'retry'
        AND r.id > COALESCE((SELECT max(u.id) FROM activity_sync_log u
          WHERE u.source_platform = 'hevy' AND u.source_id = ${c.hevyId}
            AND u.destination = 'garmin' AND u.status = 'unsynced'), 0)`;
    const status = rejectionLogStatus(Number(earlier[0]?.n ?? 0));
    await logActivitySync(sql, { sourceId: c.hevyId, destination: "garmin", status, error: outcome.error ?? null });
    return;
  }
  const status = ledgerStatusFor(outcome.status);
  if (!status) return;
  await logActivitySync(sql, {
    sourceId: c.hevyId,
    destination: "garmin",
    destinationId: outcome.activityId ? String(outcome.activityId) : null,
    status,
    sourceVersion: hevyVersion(c.workout),
  });
  // The activity id is known now, so record it now.
  //
  // Until soma#982 it was only written into the ledger, and the enrichment row waited for
  // `populateGarminIds` to find the activity in `garmin_activity_raw` — which the NEXT pipeline
  // run ingests, so the pairing arrived an hour late and nothing in this pass could act on the
  // new activity. `populateGarminIds` still runs afterwards and still repairs a missing pairing;
  // this just stops it being the only way one is ever made.
  if (outcome.activityId) {
    await sql`
      UPDATE workout_enrichment
      SET garmin_activity_id = ${outcome.activityId}, status = 'uploaded', updated_at = NOW()
      WHERE hevy_id = ${c.hevyId}`;
  }
}

/** One workout through the watch path, with any failure reported as that workout's error. */
async function settle(
  ctx: WatchSyncContext,
  c: UploadCandidate,
  pairedActivityId?: number,
  mergeOnly = false,
): Promise<UploadOutcome> {
  try {
    return await syncWorkoutWithWatch(ctx, c, { pairedActivityId, mergeOnly });
  } catch (e) {
    return { hevyId: c.hevyId, status: "error", error: (e as Error).message };
  }
}

/**
 * Orchestrate the dedup'd upload: match existing activities first, settle the workouts already
 * paired with a watch recording, then upload the still-unsent enriched workouts once their grace
 * period has passed, merging into a watch recording when there is one. Every result is logged to
 * the ledger so it is never repeated. A final match pass adopts any 409s.
 *
 * `dryRun` (default true) reports the candidates WITHOUT touching Garmin, so the selection can be
 * inspected against production before firing live.
 */
export async function uploadEnrichedToGarmin(
  sql: QueryFn,
  client: GarminClient,
  opts: {
    dryRun?: boolean;
    now?: Date;
    gateway?: GarminGateway;
    /** Hold new workouts for the grace period. A manual run turns it off (#1268). */
    waitForWatch?: boolean;
  } = {},
): Promise<UploadRunResult> {
  const dryRun = opts.dryRun ?? true;
  const waitForWatch = opts.waitForWatch ?? true;
  const now = opts.now ?? new Date();
  const athlete = await getAthleteProfile(sql);
  const settings = await getGarminSyncSettings(sql);
  await populateGarminIds(sql); // layer 1: adopt already-present activities
  // A workout that started before the start date is never offered, as in hevy2garmin. Nothing is
  // written for it, so clearing the date brings it back (#1279).
  const startDate = parseStartDate(settings.startDate);
  const inWindow = (c: UploadCandidate) => isWithinSyncWindow(c.workout?.start_time, startDate);
  const allOnWatch = await getWatchPairedWorkouts(sql, now);
  const allCandidates = await getWorkoutsToUpload(sql);
  const onWatch = allOnWatch.filter(inWindow);
  const candidates = allCandidates.filter(inWindow);
  const beforeStartDate = allOnWatch.length + allCandidates.length - onWatch.length - candidates.length;

  const outcomes: UploadOutcome[] = [];
  if (!dryRun) {
    const custom = await loadCustomMappings(sql);
    const fitSettings: FitSettings = { custom, timing: settings.timing };
    const gateway = opts.gateway ?? garminGateway(client);
    const ctx: WatchSyncContext = {
      sql,
      gateway,
      store: somaMergeStore(sql),
      strategy: settings.strategy,
      athlete,
      upload: (c, exclude) => processWorkout(client, c, athlete, exclude, fitSettings, gateway),
      deleteActivity: (id) => deleteDuplicateActivity(sql, client, id, (_c, aid) => gateway.deleteActivity(aid)),
      customMappings: custom,
      timing: settings.timing,
    };
    // The photos follow the workout once its outcome is recorded, and never change that outcome.
    const photos = async (c: UploadCandidate, outcome: UploadOutcome) => {
      if (!settings.photos) return;
      const summary = await putWorkoutPhotos(sql, client, { hevyId: c.hevyId, raw: c.workout }, outcome).catch(() => null);
      if (summary && summary.uploaded + summary.skipped > 0) outcome.photos = summary;
    };
    for (const c of onWatch) {
      const outcome = await settle(ctx, c, c.pairedActivityId);
      outcomes.push(outcome);
      await recordOutcome(sql, c, outcome);
      await photos(c, outcome);
    }
    for (const c of candidates) {
      // A watch recording reaches Garmin when the watch next syncs, often well after Hevy has the
      // workout. Uploading before then is what creates the second activity (#1268). So inside the
      // grace period the workout is only merged, the moment Garmin has the watch activity, and
      // waits when it does not (#1281).
      const mergeOnly = waitForWatch && waitsForWatch(c.workout, settings.graceMinutes, now);
      const outcome = await settle(ctx, c, undefined, mergeOnly);
      if (outcome.status === "deferred" && outcome.waitingForWatch) {
        // "No match" is the expected answer here and says nothing new. Anything else (Garmin could
        // not be asked, merging is paused) is kept, so the log shows why no merge was possible.
        const why = outcome.reason && outcome.reason !== NO_MATCH_REASON ? ` (${outcome.reason})` : "";
        outcomes.push({ ...outcome, reason: `waiting up to ${settings.graceMinutes} min for a watch recording${why}` });
        continue;
      }
      outcomes.push(outcome);
      await recordOutcome(sql, c, outcome);
      await photos(c, outcome);
    }
  }

  const after = await populateGarminIds(sql); // layer 3: adopt 409/async uploads
  return {
    candidates: candidates.length,
    beforeStartDate,
    onWatch: onWatch.length,
    uploaded: outcomes.filter((o) => o.status === "uploaded" || o.status === "replaced").length,
    matchedAfter: after.matched,
    claimsCleared: after.cleared,
    outcomes,
  };
}
