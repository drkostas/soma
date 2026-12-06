/**
 * The readiness calibration reads the runs and readings, stores what banister's calibrate learns in
 * calibration_state's single row without touching the athlete's equal-weights choice, and gives the
 * morning score the weights to use, or null for equal weights (#1284).
 */
import { describe, it, expect } from "vitest";
import { calibrate, sessionQualityByDate, computeEfficiencyFactor, shrunkWeights } from "banister";
import type { QueryFn } from "./db";
import {
  MIN_PAIRED_DAYS,
  PRIOR_DAYS,
  activeReadinessWeights,
  isEqualWeights,
  loadCalibrationInputs,
  runReadinessCalibration,
} from "./readiness-calibration";

type Call = { q: string; values: unknown[] };

function fakeDb(answer: (q: string) => Record<string, unknown>[] | Error) {
  const calls: Call[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?");
    calls.push({ q, values });
    const a = answer(q);
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as QueryFn;
  return { sql, calls };
}

/** `days` days of readings and a run every other day whose efficiency follows resting heart rate. */
function estate(forceEqual = false, days = 140) {
  const readiness: Record<string, unknown>[] = [];
  const runs: Record<string, unknown>[] = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const rhr = Math.sin(i * 1.7);
    readiness.push({ date, hrv_z_score: String(Math.cos(i * 2.3)), sleep_z_score: Math.sin(i * 0.9), rhr_z_score: rhr, body_battery_z_score: Math.cos(i * 1.1) });
    if (i % 2 === 0) {
      // 10 km at 50 minutes, the heart rate lower on a good resting-HR morning.
      runs.push({ date, distance_m: 10000, duration_s: 3000, avg_hr: 150 - 8 * rhr });
    }
  }
  return (q: string): Record<string, unknown>[] => {
    if (q.includes("COUNT(DISTINCT date)")) return [{ n: "140" }];
    if (q.includes("FROM daily_readiness")) return readiness;
    if (q.includes("FROM garmin_activity_raw")) return runs;
    if (q.includes("SELECT force_equal FROM calibration_state")) return [{ force_equal: forceEqual }];
    return [];
  };
}

describe("loadCalibrationInputs", () => {
  it("reads the days, the readings as numbers, each run's efficiency and the toggle", async () => {
    const { sql, calls } = fakeDb(estate(true));
    const input = await loadCalibrationInputs(sql);
    expect(input.dataDays).toBe(140);
    expect(input.forceEqual).toBe(true);
    expect(input.readiness[0]).toEqual({ date: "2026-01-01", hrv_z: 1, sleep_z: 0, rhr_z: 0, bb_z: 1 });
    expect(input.runs).toHaveLength(70);
    expect(input.runs[0]).toEqual({ date: "2026-01-01", ef: computeEfficiencyFactor(300, 150) });
    const runQuery = calls.find((c) => c.q.includes("FROM garmin_activity_raw"))!;
    expect(runQuery.q).toContain("typeKey' = 'running'");
    expect(runQuery.values).toEqual([3000, 900, 100]);
  });
});

describe("runReadinessCalibration", () => {
  it("stores what calibrate learns, and leaves the athlete's toggle alone", async () => {
    const { sql, calls } = fakeDb(estate());
    const c = await runReadinessCalibration(sql);
    const input = await loadCalibrationInputs(fakeDb(estate()).sql);
    const expected = calibrate({
      dataDays: 140,
      readiness: input.readiness,
      quality: sessionQualityByDate(input.runs),
      forceEqual: false,
      minPairedDays: MIN_PAIRED_DAYS,
      weighting: "shrunk",
      priorDays: PRIOR_DAYS,
    });
    expect(c).toEqual(expected);
    expect(c.phase).toBe(4);
    expect(c.correlations.rhr).toBeGreaterThan(0.9);

    const write = calls.find((q) => q.q.includes("INSERT INTO calibration_state"))!;
    expect(write.values).toEqual([c.phase, c.dataDays, JSON.stringify(c.weights), JSON.stringify(c.correlations), false, c.pairedDays]);
    expect(write.q).toContain("ON CONFLICT (id) DO UPDATE");
    expect(write.q).not.toContain("force_equal = EXCLUDED.force_equal");
  });

  it("moves the weights from equal weights by the paired days, toward the signal that went with better runs", async () => {
    // 70 runs, of which 67 have three earlier runs in their 28 days: 67 / (67 + 50) of the way.
    expect(MIN_PAIRED_DAYS).toBe(10);
    expect(PRIOR_DAYS).toBe(50);
    const { sql, calls } = fakeDb(estate());
    const c = await runReadinessCalibration(sql);
    expect(c.pairedDays).toBe(67);
    expect(c.correlations.rhr).toBeGreaterThan(0.99);
    expect(c.weights).toEqual(shrunkWeights(c.correlations, 67, 50));
    expect(isEqualWeights(c.weights)).toBe(false);
    expect(c.weights.rhr).toBeGreaterThan(0.25);
    for (const k of ["hrv", "sleep", "bb"] as const) expect(c.weights[k]).toBeLessThan(c.weights.rhr);
    const write = calls.find((q) => q.q.includes("INSERT INTO calibration_state"))!;
    expect(write.values[2]).toBe(JSON.stringify(c.weights));
    expect(write.values[5]).toBe(67);
  });

  it("keeps equal weights under ten paired days", async () => {
    // 24 days: 12 runs, of which 9 have three earlier runs in their 28 days.
    const { sql, calls } = fakeDb(estate(false, 24));
    const c = await runReadinessCalibration(sql);
    expect(c.pairedDays).toBe(9);
    expect(isEqualWeights(c.weights)).toBe(true);
    const write = calls.find((q) => q.q.includes("INSERT INTO calibration_state"))!;
    expect(write.values[2]).toBe(JSON.stringify({ hrv: 0.25, sleep: 0.25, rhr: 0.25, bb: 0.25 }));
  });
});

describe("activeReadinessWeights", () => {
  const row = (weights: unknown, force_equal = false) => fakeDb(() => [{ weights, force_equal }]).sql;

  it("gives the stored personal weights", async () => {
    const w = { hrv: 0.25, sleep: 0.2, rhr: 0.43, bb: 0.12 };
    expect(await activeReadinessWeights(row(w))).toEqual(w);
    expect(await activeReadinessWeights(row(JSON.stringify(w)))).toEqual(w);
  });

  it("is null for equal weights, the equal-weights choice, no row and a missing table", async () => {
    expect(await activeReadinessWeights(row({ hrv: 0.25, sleep: 0.25, rhr: 0.25, bb: 0.25 }))).toBeNull();
    expect(await activeReadinessWeights(row({ hrv: 0.7, sleep: 0.1, rhr: 0.1, bb: 0.1 }, true))).toBeNull();
    expect(await activeReadinessWeights(fakeDb(() => []).sql)).toBeNull();
    const missing = Object.assign(new Error("relation does not exist"), { code: "42P01" });
    expect(await activeReadinessWeights(fakeDb(() => missing).sql)).toBeNull();
  });

  it("is null for weights that are not four sensible numbers", async () => {
    expect(await activeReadinessWeights(row(null))).toBeNull();
    expect(await activeReadinessWeights(row({ hrv: 1, sleep: 0, rhr: 0 }))).toBeNull();
    expect(await activeReadinessWeights(row({ hrv: -0.5, sleep: 0.5, rhr: 0.5, bb: 0.5 }))).toBeNull();
    expect(await activeReadinessWeights(row({ hrv: 0, sleep: 0, rhr: 0, bb: 0 }))).toBeNull();
  });

  it("passes any other database error on", async () => {
    await expect(activeReadinessWeights(fakeDb(() => new Error("connection reset")).sql)).rejects.toThrow("connection reset");
  });
});
