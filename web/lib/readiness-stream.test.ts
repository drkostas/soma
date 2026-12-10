import { describe, it, expect } from "vitest";
import { computeDailyReadiness } from "./readiness-stream";
import type { QueryFn } from "./db";


describe("readiness stream — Python parity", () => {
  it("computeDailyReadiness: an 11-day-old 3.7 h night never triggers sleep_under_5h; a night-less target → unknown", async () => {
    // Baseline with proper nights up to 08-23 (3.7 h that night), then RHR-only rows,
    // exactly the shape Garmin produced from 2026-08-24 on.
    const rows: Record<string, unknown>[] = [];
    for (let d = 1; d <= 23; d++) {
      rows.push({ date: `2026-08-${String(d).padStart(2, "0")}`, avg_overnight_hrv: 70, sleep_time_seconds: d === 23 ? 13380 : 25200, resting_heart_rate: 50, body_battery_at_wake: 70 });
    }
    for (let d = 24; d <= 31; d++) rows.push({ date: `2026-08-${d}`, avg_overnight_hrv: null, sleep_time_seconds: null, resting_heart_rate: 50, body_battery_at_wake: null });
    for (let d = 1; d <= 4; d++) rows.push({ date: `2026-09-0${d}`, avg_overnight_hrv: null, sleep_time_seconds: null, resting_heart_rate: 46, body_battery_at_wake: null });
    const writes: unknown[][] = [];
    const sql = (async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      if (strings[0].includes("INSERT INTO daily_readiness")) { writes.push(vals); return []; }
      return rows;
    }) as unknown as QueryFn;
    const out = await computeDailyReadiness(sql, "2026-09-04");
    expect(out.traffic_light).toBe("unknown");
    expect(out.flags).toEqual(["no_sleep_data"]);
    expect(out.composite_score).toBeNull();
    expect(out.rhr_z_score).not.toBeNull(); // the signal that exists is still scored
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain("unknown"); // what gets persisted is the unknown light
  });

  it("computeDailyReadiness: no row for the date → unknown / no_target_data, nothing green persisted", async () => {
    const writes: unknown[][] = [];
    const sql = (async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      if (strings[0].includes("INSERT INTO daily_readiness")) { writes.push(vals); return []; }
      return [{ date: "2026-09-01", avg_overnight_hrv: 70, sleep_time_seconds: 25200, resting_heart_rate: 50, body_battery_at_wake: 70 }];
    }) as unknown as QueryFn;
    const out = await computeDailyReadiness(sql, "2026-09-04");
    expect(out.traffic_light).toBe("unknown");
    expect(out.flags).toEqual(["no_target_data"]);
    expect(writes).toHaveLength(0);
  });
});

describe("readiness with personal weights (#1284)", () => {
  // Twenty varied mornings, then a target day with every signal present.
  const health: Record<string, unknown>[] = [];
  for (let d = 1; d <= 20; d++) {
    health.push({ date: `2026-11-${String(d).padStart(2, "0")}`, avg_overnight_hrv: 60 + (d % 5) * 3, sleep_time_seconds: 25200 + (d % 4) * 900, resting_heart_rate: 48 + (d % 3), body_battery_at_wake: 60 + (d % 6) * 4 });
  }
  health.push({ date: "2026-11-21", avg_overnight_hrv: 75, sleep_time_seconds: 23400, resting_heart_rate: 47, body_battery_at_wake: 55 });

  function db(calibration: Record<string, unknown>[]) {
    const writes: unknown[][] = [];
    const sql = (async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const q = strings.join("?");
      if (q.includes("INSERT INTO daily_readiness")) { writes.push(vals); return []; }
      if (q.includes("FROM calibration_state")) return calibration;
      return health;
    }) as unknown as QueryFn;
    return { sql, writes };
  }

  it("weighs the composite with the stored weights and records it as personal", async () => {
    const equal = db([{ weights: { hrv: 0.25, sleep: 0.25, rhr: 0.25, bb: 0.25 }, force_equal: false }]);
    const personal = db([{ weights: { hrv: 0.6, sleep: 0.1, rhr: 0.2, bb: 0.1 }, force_equal: false }]);
    const a = await computeDailyReadiness(equal.sql, "2026-11-21");
    const b = await computeDailyReadiness(personal.sql, "2026-11-21");
    const z = [a.hrv_z_score, a.sleep_z_score, a.rhr_z_score, a.body_battery_z_score] as number[];
    expect(a.composite_score).toBeCloseTo((z[0] + z[1] + z[2] + z[3]) / 4, 3);
    expect(b.composite_score).toBeCloseTo(0.6 * z[0] + 0.1 * z[1] + 0.2 * z[2] + 0.1 * z[3], 3);
    expect(b.traffic_light).toBe(a.traffic_light);
    expect(equal.writes[0]).toContain("equal");
    expect(personal.writes[0]).toContain("personal");
  });

  it("uses equal weights when the athlete chose them", async () => {
    const forced = db([{ weights: { hrv: 0.6, sleep: 0.1, rhr: 0.2, bb: 0.1 }, force_equal: true }]);
    const out = await computeDailyReadiness(forced.sql, "2026-11-21");
    const z = [out.hrv_z_score, out.sleep_z_score, out.rhr_z_score, out.body_battery_z_score] as number[];
    expect(out.composite_score).toBeCloseTo((z[0] + z[1] + z[2] + z[3]) / 4, 3);
    expect(forced.writes[0]).toContain("equal");
  });
});
