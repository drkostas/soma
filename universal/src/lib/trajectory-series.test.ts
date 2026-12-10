import { describe, it, expect } from "vitest";
import { trajectorySeries } from "./trajectory-series";

describe("trajectorySeries", () => {
  it("gives the three lines day by day, with gaps for missing or impossible values", () => {
    const s = trajectorySeries([
      { date: "2026-12-01", optimal: 50.1, fitnessOnly: 51.4, actual: 49.8 },
      { date: "2026-12-02", optimal: 50.2, fitnessOnly: null, actual: null },
      { date: "2026-12-03", optimal: 0, fitnessOnly: Number.NaN, actual: -1 },
    ]);
    expect(s.optimal).toEqual([50.1, 50.2, null]);
    expect(s.actual).toEqual([49.8, null, null]);
    expect(s.fitnessOnly).toEqual([51.4, null, null]);
    expect(s.hasFitnessOnly).toBe(true);
  });

  it("draws no fresh-legs line when the route did not send one", () => {
    const s = trajectorySeries([
      { date: "2026-12-01", optimal: 50.1, actual: 49.8 },
      { date: "2026-12-02", optimal: 50.2, actual: null },
    ]);
    expect(s.fitnessOnly).toEqual([null, null]);
    expect(s.hasFitnessOnly).toBe(false);
  });
});
