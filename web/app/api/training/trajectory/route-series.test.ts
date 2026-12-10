/**
 * The app's trajectory route projects the same daily loads as the training page, now built by
 * banister's buildDatedLoads (#1321). In UTC it answers exactly what the hand-built series answered.
 * On a server ahead of UTC it runs from the first reading to the race day, where the first version
 * stepped local midnights, ran a day early and dropped the race day (#1286).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectVdotSeries, type DatedLoad } from "banister";

const h = vi.hoisted(() => ({
  sql: vi.fn(),
  live: null as unknown,
}));

vi.mock("@/lib/db", () => ({ getDb: () => h.sql }));
vi.mock("@/lib/live-plan", () => ({ getLivePlan: async () => h.live }));

import { GET } from "./route";

const day = (start: string, n: number) => new Date(Date.parse(start + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

const BANISTER = { p0: 38.2, k1: 0.06, k2: 0.09, tau1: 31.6, tau2: 8.2, current_vdot: 41.1 };
const RACE = "2026-06-04";
const actuals = Array.from({ length: 14 }, (_, i) => ({ date: day("2026-03-01", i * 7), vo2max: 40 + i * 0.2 }));
const pmc = Array.from({ length: 150 }, (_, i) => ({ date: day("2026-01-01", i), daily_load: i % 7 === 3 ? 0 : Math.round(150 + 120 * Math.sin(i * 0.7) ** 2) }));
const types = ["easy", "tempo", "rest", "intervals", "easy", "long", "rest"];
const km = [8, 10, 0, 9, 6, 18, 0];
const planDays = Array.from({ length: 42 }, (_, i) => ({
  day_date: day("2026-04-24", i),
  run_type: types[i % 7],
  target_distance_km: km[i % 7] === 0 ? 0 : km[i % 7] + (i % 3),
}));

/** The route's answer before #1321, computed the way it computed it. */
function previousTrajectory() {
  const INTENSITY: Record<string, number> = { easy: 0.6, recovery: 0.5, tempo: 1.0, threshold: 1.0, intervals: 1.2, long: 0.8, race: 1.3, rest: 0 };
  const historicalLoadMap = new Map<string, number>();
  for (const r of pmc) if (r.daily_load > 0) historicalLoadMap.set(r.date, r.daily_load);
  const recentActual = [...historicalLoadMap.values()].slice(-30).filter((v) => v > 0);
  const avgActual = recentActual.reduce((s, v) => s + v, 0) / recentActual.length;
  const rawPlan = planDays.map((d) => d.target_distance_km * (INTENSITY[d.run_type] || 0.6)).filter((v) => v > 0);
  const scale = avgActual / (rawPlan.reduce((s, v) => s + v, 0) / rawPlan.length);
  const planLoadMap = new Map<string, number>();
  for (const d of planDays) {
    const raw = d.target_distance_km * (INTENSITY[d.run_type] || 0.6);
    if (raw > 0) planLoadMap.set(d.day_date, raw * scale);
  }
  const start = new Date(actuals[0].date + "T00:00:00");
  const end = new Date(RACE + "T00:00:00");
  const lookbackDays = Math.ceil(5 * Math.max(BANISTER.tau1, BANISTER.tau2));
  const allLoads: DatedLoad[] = [];
  for (let ms = start.getTime() - lookbackDays * 86400000; ms <= end.getTime(); ms += 86400000) {
    const dateStr = new Date(ms).toISOString().split("T")[0];
    allLoads.push({ date: dateStr, load: historicalLoadMap.get(dateStr) ?? planLoadMap.get(dateStr) ?? 0 });
  }
  const projected = projectVdotSeries(allLoads, BANISTER);
  const optimalMap = new Map<string, number>();
  allLoads.forEach((l, i) => { if (l.date >= actuals[0].date) optimalMap.set(l.date, projected[i]); });
  const actualMap = new Map(actuals.map((a) => [a.date, a.vo2max]));
  const trajectory: { date: string; optimal: number; actual: number | null }[] = [];
  for (let ms = start.getTime(); ms <= end.getTime(); ms += 86400000) {
    const dateStr = new Date(ms).toISOString().split("T")[0];
    trajectory.push({
      date: dateStr,
      optimal: Math.round((optimalMap.get(dateStr) ?? BANISTER.current_vdot) * 10) / 10,
      actual: actualMap.has(dateStr) ? Math.round((actualMap.get(dateStr) as number) * 10) / 10 : null,
    });
  }
  return trajectory;
}

const TZ = process.env.TZ;

beforeEach(() => {
  h.live = {
    plan: { race_date: RACE, goal_time_seconds: 6300 },
    days: planDays,
    engagement: { planLive: true },
  };
  h.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("FROM banister_params")) return [BANISTER];
    if (q.includes("FROM fitness_trajectory")) return actuals;
    if (q.includes("FROM pmc_daily")) return pmc;
    return [];
  });
});

afterEach(() => {
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

/** The route's answer without the fresh-legs value (#1286), which the previous code did not have. */
async function trajectory() {
  const res = await GET();
  const body = (await res.json()) as { trajectory: { date: string; optimal: number; fitnessOnly: number | null; actual: number | null }[] };
  return body.trajectory.map(({ date, optimal, actual }) => ({ date, optimal, actual }));
}

describe("GET /api/training/trajectory", () => {
  it("answers what it answered before, on a server running in UTC", async () => {
    process.env.TZ = "UTC";
    expect(await trajectory()).toEqual(previousTrajectory());
  });

  it("runs from the first reading to the race day on a server ahead of UTC", async () => {
    process.env.TZ = "UTC";
    const utc = await trajectory();
    process.env.TZ = "Asia/Tokyo";
    const ahead = await trajectory();
    expect(ahead).toEqual(utc);
    expect(ahead[0].date).toBe(actuals[0].date);
    expect(ahead.at(-1)!.date).toBe(RACE);
    expect(ahead[0].actual).toBe(40);
    // The hand-built loops started and ended a day early there.
    const before = previousTrajectory();
    expect(before[0].date).toBe(day(actuals[0].date, -1));
    expect(before.at(-1)!.date).toBe(day(RACE, -1));
  });

  it("draws the plan into the curve, so a plan without runs changes the race-day value", async () => {
    process.env.TZ = "UTC";
    const withPlan = (await trajectory()).at(-1)!.optimal;
    h.live = { ...(h.live as object), days: planDays.map((d) => ({ ...d, target_distance_km: 0 })) };
    const withoutRuns = (await trajectory()).at(-1)!.optimal;
    expect(withPlan).not.toBe(withoutRuns);
  });
});
