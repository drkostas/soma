import { describe, expect, it } from "vitest";
import { taperGuidance } from "./taper-guidance";

const base = { raceDate: "2027-04-11", weightKg: 74.5, targetCarbsG: 180, targetProteinG: 150 };

describe("taperGuidance", () => {
  it("has nothing to show without a race, or more than two weeks before it", () => {
    expect(taperGuidance({ ...base, raceDate: null, today: "2027-04-01" })).toBeNull();
    expect(taperGuidance({ ...base, today: "2027-03-27" })).toBeNull();
  });

  it("starts the volume taper 14 days out at 6 g of carbs per kg", () => {
    const g = taperGuidance({ ...base, today: "2027-03-28" })!;
    expect(g.phase).toBe("volume_taper");
    expect(g.daysToRace).toBe(14);
    expect(g.carbGPerKg).toBe(6);
    expect(g.carbG).toBe(447);
  });

  it("gives 7 g in the final week and 10 g in the last 3 days", () => {
    expect(taperGuidance({ ...base, today: "2027-04-04" })!.carbGPerKg).toBe(7);
    const load = taperGuidance({ ...base, today: "2027-04-08" })!;
    expect(load.phase).toBe("glycogen_loading");
    expect(load.carbG).toBe(745);
  });

  it("keeps protein at 1.8 g per kg or the day's own when that is higher", () => {
    // 150 g at 74.5 kg is 2.0 g per kg, above the 1.8 floor.
    expect(taperGuidance({ ...base, today: "2027-04-04" })!.proteinGPerKg).toBe(2);
    const low = taperGuidance({ ...base, targetProteinG: 100, today: "2027-04-04" })!;
    expect(low.proteinGPerKg).toBe(1.8);
    expect(low.proteinG).toBe(134);
  });

  it("never asks for fewer carbs than the day's own target", () => {
    // 600 g at 74.5 kg is 8.1 g per kg, above the final week's 7.
    expect(taperGuidance({ ...base, targetCarbsG: 600, today: "2027-04-04" })!.carbGPerKg).toBe(8.1);
  });

  it("covers race day and the week after, then stops", () => {
    expect(taperGuidance({ ...base, today: "2027-04-11" })!.phase).toBe("race_day");
    const after = taperGuidance({ ...base, today: "2027-04-18" })!;
    expect(after.phase).toBe("recovery");
    expect(after.daysToRace).toBe(-7);
    expect(taperGuidance({ ...base, today: "2027-04-19" })).toBeNull();
  });

  it("gives per-kg numbers and no grams without a weigh-in", () => {
    const g = taperGuidance({ ...base, weightKg: null, today: "2027-04-04" })!;
    expect(g.carbGPerKg).toBe(7);
    expect(g.carbG).toBeNull();
    expect(g.proteinG).toBeNull();
  });
});
