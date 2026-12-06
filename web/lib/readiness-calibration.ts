/**
 * Personal readiness calibration (#1284).
 *
 * The morning readiness score adds four signals: heart-rate variability, sleep, resting heart rate
 * and body battery. This step learns how much each should count from the athlete's own runs. How
 * well a run went is its running efficiency (speed per heartbeat) against the median of the runs of
 * the 28 days before it, and a signal that went with better runs counts more.
 *
 * banister does the pairing, the correlations and the weights (`calibrate`). The weights start at
 * equal weights and move toward the signals that went with better runs only as far as the paired
 * days allow (banister's shrunkWeights). On this athlete's own 62 run days, scored with weights
 * learned only from earlier days, that ranked the runs better than equal weights in 80 to 94% of
 * resamples, while weighting by the size of each link alone did no better than equal weights.
 *
 * This file reads the rows, and stores the result in calibration_state's single row, which the
 * readiness score (readiness-stream.ts), the training graph and the forward simulation read. The
 * equal-weights toggle on that row is the athlete's choice and is never overwritten here.
 */
import type { QueryFn } from "./db";
import {
  EQUAL_WEIGHTS,
  SHRINK_PRIOR_DAYS,
  SIGNAL_NAMES,
  calibrate,
  computeEfficiencyFactor,
  sessionQualityByDate,
  type Calibration,
  type CalibrationDay,
  type RunEfficiency,
  type Weights,
} from "banister";

/** A run shorter than this, or without a believable heart rate, says little about the day. */
export const MIN_RUN_M = 3000;
export const MIN_RUN_S = 900;
export const MIN_RUN_HR = 100;

/**
 * Equal weights until this many days pair a morning reading with a run, where banister gives no
 * correlation. From there the weights move from equal weights by paired / (paired + PRIOR_DAYS).
 */
export const MIN_PAIRED_DAYS = 10;

/** How many paired days the equal weights count as: 50 paired days move the weights halfway. */
export const PRIOR_DAYS = SHRINK_PRIOR_DAYS;

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

/** Everything `calibrate` needs, read from the database. */
export async function loadCalibrationInputs(sql: QueryFn): Promise<{
  dataDays: number;
  readiness: CalibrationDay[];
  runs: RunEfficiency[];
  forceEqual: boolean;
}> {
  const [countRows, readinessRows, runRows, stateRows] = await Promise.all([
    // Days of readiness data, as the phases were defined (the Python calibration counted these).
    sql`
      SELECT COUNT(DISTINCT date) AS n FROM daily_health_summary
      WHERE avg_overnight_hrv IS NOT NULL AND sleep_time_seconds IS NOT NULL
        AND resting_heart_rate IS NOT NULL`,
    sql`
      SELECT date::text AS date, hrv_z_score, sleep_z_score, rhr_z_score, body_battery_z_score
      FROM daily_readiness ORDER BY date`,
    // The longest outdoor run of each day. A treadmill's distance comes from the wrist, so its
    // speed per heartbeat is not comparable with a run measured by GPS.
    sql`
      SELECT DISTINCT ON ((raw_json->>'startTimeLocal')::date)
             (raw_json->>'startTimeLocal')::date::text AS date,
             (raw_json->>'distance')::float AS distance_m,
             (raw_json->>'duration')::float AS duration_s,
             (raw_json->>'averageHR')::float AS avg_hr
      FROM garmin_activity_raw
      WHERE endpoint_name = 'summary'
        AND raw_json->'activityType'->>'typeKey' = 'running'
        AND (raw_json->>'distance')::float >= ${MIN_RUN_M}
        AND (raw_json->>'duration')::float >= ${MIN_RUN_S}
        AND (raw_json->>'averageHR')::float >= ${MIN_RUN_HR}
      ORDER BY (raw_json->>'startTimeLocal')::date, (raw_json->>'distance')::float DESC`,
    sql`SELECT force_equal FROM calibration_state WHERE id = 1`,
  ]);

  const readiness: CalibrationDay[] = readinessRows.map((r) => ({
    date: String(r.date),
    hrv_z: num(r.hrv_z_score),
    sleep_z: num(r.sleep_z_score),
    rhr_z: num(r.rhr_z_score),
    bb_z: num(r.body_battery_z_score),
  }));
  const runs: RunEfficiency[] = runRows.map((r) => ({
    date: String(r.date),
    ef: computeEfficiencyFactor(Number(r.duration_s) / (Number(r.distance_m) / 1000), Number(r.avg_hr)),
  }));
  return {
    dataDays: Number(countRows[0]?.n ?? 0),
    readiness,
    runs,
    forceEqual: stateRows[0]?.force_equal === true,
  };
}

/** Compute the calibration and store it in calibration_state's single row. */
export async function runReadinessCalibration(sql: QueryFn): Promise<Calibration> {
  const input = await loadCalibrationInputs(sql);
  const c = calibrate({
    dataDays: input.dataDays,
    readiness: input.readiness,
    quality: sessionQualityByDate(input.runs),
    forceEqual: input.forceEqual,
    minPairedDays: MIN_PAIRED_DAYS,
    weighting: "shrunk",
    priorDays: PRIOR_DAYS,
  });
  // force_equal keeps the row's own value: the toggle may have changed it since it was read.
  await sql`
    INSERT INTO calibration_state (id, phase, data_days, weights, correlations, force_equal, paired_days, updated_at, computed_at)
    VALUES (1, ${c.phase}, ${c.dataDays}, ${JSON.stringify(c.weights)}::jsonb, ${JSON.stringify(c.correlations)}::jsonb,
            ${c.forceEqual}, ${c.pairedDays}, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      phase = EXCLUDED.phase, data_days = EXCLUDED.data_days, weights = EXCLUDED.weights,
      correlations = EXCLUDED.correlations, paired_days = EXCLUDED.paired_days,
      updated_at = NOW(), computed_at = NOW()`;
  return c;
}

/** True when every signal has the same weight (within rounding). */
export function isEqualWeights(w: Weights): boolean {
  return SIGNAL_NAMES.every((k) => Math.abs((w[k] ?? 0) - EQUAL_WEIGHTS[k]) < 1e-9);
}

/**
 * The weights the morning score should use, or null for equal weights: when the row is missing,
 * when the athlete chose equal weights, when the stored weights are not four sensible numbers, or
 * when they are equal anyway.
 */
export async function activeReadinessWeights(sql: QueryFn): Promise<Weights | null> {
  let rows: Record<string, unknown>[];
  try {
    rows = await sql`SELECT weights, force_equal FROM calibration_state WHERE id = 1`;
  } catch (err) {
    if ((err as { code?: string })?.code === "42P01") return null;
    throw err;
  }
  const row = rows[0];
  if (!row || row.force_equal === true) return null;
  const raw = (typeof row.weights === "string" ? JSON.parse(row.weights) : row.weights) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") return null;
  const w = {} as Weights;
  for (const k of SIGNAL_NAMES) {
    const v = Number(raw[k]);
    if (!Number.isFinite(v) || v < 0) return null;
    w[k] = v;
  }
  const total = SIGNAL_NAMES.reduce((a, k) => a + w[k], 0);
  if (!(total > 0)) return null;
  return isEqualWeights(w) ? null : w;
}
