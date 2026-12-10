import { describe, it, expect } from "vitest";
import { KCAL_PER_STEP_PER_KG, pyRound } from "macro-engine-core";
import { reconcile, type DayActivity, type ReconcileInput } from "./close-day";

const activity = (over: Partial<DayActivity> = {}): DayActivity => ({
  steps: 12_000,
  runCalories: 0,
  runSteps: 0,
  runDistanceKm: 0,
  gymCalories: 0,
  gymByTitle: {},
  ...over,
});

const input = (over: Partial<ReconcileInput> = {}): ReconcileInput => ({
  activity: activity(),
  runEnabled: true,
  bmr: 1700,
  weightKg: 75,
  deficitUsed: 800,
  manualOverride: false,
  targetProtein: 150,
  targetFat: 60,
  ...over,
});

const walk = (steps: number, kg = 75) => pyRound(steps * KCAL_PER_STEP_PER_KG * kg);

describe("reconcile", () => {
  it("counts a skipped run and an unmatched workout as nothing", () => {
    // The plan predicted a run and a workout, but the day held neither: only BMR and steps burn.
    const r = reconcile(input());
    expect(r.tdee).toBe(pyRound(1700 + walk(12_000)));
    expect(r.target).toBe(r.tdee! - 800);
    expect(r.keptBecause).toBeNull();
  });

  it("takes a run's own steps out of the walking steps, so the run is not burned twice", () => {
    const run = activity({ steps: 14_000, runCalories: 390, runSteps: 5_230, runDistanceKm: 5.3 });
    const r = reconcile(input({ activity: run }));
    expect(r.tdee).toBe(pyRound(1700 + walk(14_000 - 5_230) + 390));
  });

  it("leaves the run out when the day's run was switched off", () => {
    const run = activity({ steps: 14_000, runCalories: 390, runSteps: 5_230 });
    const r = reconcile(input({ activity: run, runEnabled: false }));
    expect(r.tdee).toBe(pyRound(1700 + walk(14_000)));
  });

  it("adds the gym work Hevy recorded", () => {
    const gym = activity({ gymCalories: 320, gymByTitle: { "Upper A": 320 } });
    expect(reconcile(input({ activity: gym })).tdee).toBe(pyRound(1700 + walk(12_000) + 320));
  });

  it("gives carbs the calories the target leaves after protein and fat", () => {
    const r = reconcile(input());
    expect(r.targetCarbs).toBe(Math.round((r.target! - 150 * 4 - 60 * 9) / 4));
  });

  it("keeps a hand-set target but still records the burn", () => {
    const r = reconcile(input({ manualOverride: true }));
    expect(r.target).toBeNull();
    expect(r.targetCarbs).toBeNull();
    expect(r.tdee).toBe(pyRound(1700 + walk(12_000)));
    expect(r.keptBecause).toBe("manual_override");
  });

  it("recomputes nothing without a BMR or a weight, rather than burning from a stand-in", () => {
    expect(reconcile(input({ bmr: null }))).toEqual({ tdee: null, target: null, targetCarbs: null, keptBecause: "no_bmr" });
    expect(reconcile(input({ weightKg: null })).keptBecause).toBe("no_weight");
  });

  it("records the burn but keeps the target of a day that was never planned", () => {
    const r = reconcile(input({ deficitUsed: null }));
    expect(r.tdee).not.toBeNull();
    expect(r.target).toBeNull();
    expect(r.keptBecause).toBe("no_deficit");
  });

  it("leaves carbs alone when protein or fat was never planned", () => {
    expect(reconcile(input({ targetFat: null })).targetCarbs).toBeNull();
  });

  it("keeps the plan for a day Garmin has no step count for, since its burn is unknown", () => {
    const r = reconcile(input({ activity: activity({ steps: null }) }));
    expect(r).toEqual({ tdee: null, target: null, targetCarbs: null, keptBecause: "no_steps" });
  });

  it("counts a day of zero steps as zero steps", () => {
    expect(reconcile(input({ activity: activity({ steps: 0 }) })).tdee).toBe(1700);
  });
});
