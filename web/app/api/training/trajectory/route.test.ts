/**
 * The trajectory route gives each day the Banister VDOT and the same curve with the fatigue term
 * left out, the VDOT with fresh legs (#1286). The fresh-legs value is never below the Banister
 * value, and the two are the same when the fitted model has no fatigue term.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  params: { p0: 40, k1: 0.003, k2: 0.008, tau1: 45, tau2: 7, current_vdot: 45 },
}));

const day = (i: number) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);

vi.mock("@/lib/db", () => ({
  getDb: () => (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("banister_params")) return Promise.resolve([h.params]);
    if (q.includes("fitness_trajectory")) {
      return Promise.resolve([0, 10, 20, 30].map((i) => ({ date: day(i), vo2max: 45 + i / 20 })));
    }
    if (q.includes("pmc_daily")) {
      // Six weeks of training with a rest day each week.
      return Promise.resolve(Array.from({ length: 42 }, (_, i) => ({ date: day(i), daily_load: i % 7 === 6 ? 0 : 90 })));
    }
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/live-plan", () => ({
  getLivePlan: async () => ({
    plan: { race_date: day(60), goal_time_seconds: 5400 },
    days: Array.from({ length: 18 }, (_, i) => ({ day_date: day(42 + i), run_type: i % 3 === 2 ? "rest" : "easy", target_distance_km: 8 })),
    engagement: { state: "live" },
  }),
}));

import { GET } from "./route";

type Point = { date: string; optimal: number; fitnessOnly: number | null; actual: number | null };

async function trajectory(): Promise<Point[]> {
  const res = await GET();
  const body = (await res.json()) as { trajectory: Point[] };
  return body.trajectory;
}

describe("GET /api/training/trajectory fitnessOnly", () => {
  beforeEach(() => {
    h.params = { p0: 40, k1: 0.003, k2: 0.008, tau1: 45, tau2: 7, current_vdot: 45 };
  });

  it("gives every day a fresh-legs value that is never below the Banister value", async () => {
    const t = await trajectory();
    expect(t.length).toBe(61);
    for (const p of t) {
      expect(p.fitnessOnly).not.toBeNull();
      expect(p.fitnessOnly as number).toBeGreaterThanOrEqual(p.optimal);
    }
    // Weeks of training leave fatigue, so on some day the two must differ.
    expect(t.some((p) => (p.fitnessOnly as number) > p.optimal)).toBe(true);
  });

  it("gives the same value as the Banister VDOT when the model has no fatigue term", async () => {
    // The route reads a k2 of 0 as missing and takes the default, so use a fatigue term too small
    // to change a value rounded to 0.1.
    h.params = { ...h.params, k2: 1e-9 };
    for (const p of await trajectory()) expect(p.fitnessOnly).toBe(p.optimal);
  });
});
