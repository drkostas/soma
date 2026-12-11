import { describe, it, expect } from "vitest";
import { bodyText, durationText, floorNote, goalDeficitText, numberStep, numberText, railLines, type ModeNumber, type ModeRails } from "./diet-mode";

const num = (over: Partial<ModeNumber>): ModeNumber => ({
  label: "Daily deficit", unit: "kcal/day", min: 0, max: 1200, default: 500, value: 800, explanation: "", ...over,
});

describe("numberText", () => {
  it("writes a kcal number with its unit and an offset with its sign", () => {
    expect(numberText(num({}))).toBe("800 kcal/day");
    expect(numberText(num({ unit: "% of TDEE", value: 2 }))).toBe("+2% of TDEE");
    expect(numberText(num({ unit: "% of TDEE", value: -3 }))).toBe("-3% of TDEE");
    expect(numberText(num({ unit: "% of TDEE", value: 0 }))).toBe("0% of TDEE");
  });

  it("steps a share by half a percent, a weekly step by 10 and a daily number by 50", () => {
    expect(numberStep(num({ unit: "% of TDEE" }))).toBe(0.5);
    expect(numberStep(num({ unit: "kcal/week" }))).toBe(10);
    expect(numberStep(num({}))).toBe(50);
  });
});

describe("durationText", () => {
  // The month's short name comes from the runtime's own locale data ("Sep" or "Sept").
  const sep1 = new Date("2026-09-01T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

  it("says how long the mode has run and how far past its limit", () => {
    expect(durationText({ current: "aggressive", since: "2026-09-01", daysInMode: 100, maxDurationDays: 84, overLimitDays: 16 }))
      .toBe(`since ${sep1}, 100 days, 16 past the 84-day limit`);
    expect(durationText({ current: "aggressive", since: "2026-09-01", daysInMode: 1, maxDurationDays: 84, overLimitDays: 0 }))
      .toBe(`since ${sep1}, 1 day of at most 84`);
  });

  it("gives only the limit when the start is unknown, and nothing without a limit", () => {
    expect(durationText({ current: "reverse", since: null, daysInMode: null, maxDurationDays: 42, overLimitDays: null })).toBe("limit 42 days");
    expect(durationText({ current: "standard", since: null, daysInMode: null, maxDurationDays: null, overLimitDays: null })).toBeNull();
  });
});

describe("bodyText", () => {
  it("names the body fat's source, the fat-free mass and the tier", () => {
    expect(bodyText({ bodyFatPct: 23.5, bodyFatSource: "profile", weightKg: 74.45, ffmKg: 57 }, "T2"))
      .toBe("Body fat 23.5% (the profile's estimate) at 74.45 kg, fat-free mass 57 kg, tier T2");
    expect(bodyText({ bodyFatPct: null, bodyFatSource: null, weightKg: 74.45, ffmKg: null }, null)).toBeNull();
  });
});

describe("railLines", () => {
  const rails: ModeRails = {
    rate: { status: "green", rate7DayPct: -0.31, softCap: 0.75, hardCap: 1, cutStartKnown: true },
    protein: { status: "unknown", floorG: null, daysBelowFloor: null, daysCounted: 0 },
    counter: { status: "unknown", days: null, thresholds: null, daysCounted: 0 },
    plateau: { status: "unknown", type: null, daysStalled: 0, slopeKgPerWk: null },
    refeed: { pressure: null, suggested: false, targets: null },
  };

  it("says unknown in words, never green, when nothing was logged", () => {
    const lines = railLines(rails);
    expect(lines.map((l) => l.label)).toEqual(["Weekly loss", "Protein floor", "Deficit days", "Plateau"]);
    expect(lines[0]).toEqual({ label: "Weekly loss", text: "losing 0.31% of body weight a week, within the 0.75% a week the tier advises", tone: "ok" });
    expect(lines.slice(1).every((l) => l.tone === "muted")).toBe(true);
  });

  it("warns on a loss over the cap and a protein shortfall, and leaves out the rate outside a cut", () => {
    const warn = railLines({
      ...rails,
      rate: { status: "red", rate7DayPct: -1.4, softCap: 0.75, hardCap: 1, cutStartKnown: true },
      protein: { status: "amber", floorG: 120, daysBelowFloor: 3, daysCounted: 4 },
    });
    expect(warn[0]).toMatchObject({ tone: "warn", text: "losing 1.40% of body weight a week, over the 1% cap for two weeks" });
    expect(warn[1]).toMatchObject({ tone: "warn", text: "3 days in a row under 120 g" });
    expect(railLines({ ...rails, rate: { ...rails.rate, status: "not_cutting" } })[0].label).toBe("Protein floor");
  });

  it("suggests a refeed with its targets from a pressure the server marks", () => {
    const lines = railLines({ ...rails, refeed: { pressure: 64, suggested: true, targets: { kcal: 2500, proteinG: 150, carbsG: 525, fatG: 53 } } });
    expect(lines.at(-1)).toEqual({
      label: "Refeed",
      text: "pressure 64 of 100, a refeed day is suggested (2500 kcal, 150 g protein, 525 g carbs, 53 g fat)",
      tone: "warn",
    });
  });
});

describe("floorNote", () => {
  it("explains a raised target and the deficit it leaves", () => {
    expect(floorNote({ softFloor: 1754, hardFloor: 1754, breach: "hard", ffmKg: 57, mode: "standard", raisedFrom: 1584 }, 630, 800))
      .toBe("The target would be 1584, under the standard mode's floor of 1754 kcal for 57 kg of fat-free mass, so it is raised and the day's deficit is 630 instead of 800.");
  });

  it("warns under the resting burn in the aggressive mode, and says nothing above the floor", () => {
    expect(floorNote({ softFloor: 1754, hardFloor: 1425, breach: "soft", ffmKg: 57, mode: "aggressive", raisedFrom: null }))
      .toBe("The target is under the resting burn of 1754 kcal for 57 kg of fat-free mass. The aggressive mode allows it down to 1425.");
    expect(floorNote({ softFloor: 1754, hardFloor: 1754, breach: "none", ffmKg: 57, mode: "standard", raisedFrom: null })).toBeNull();
    expect(floorNote(null)).toBeNull();
  });
});

describe("goalDeficitText", () => {
  it("shows a deficit with a minus, a surplus with a plus, and nothing at maintenance", () => {
    expect(goalDeficitText(800)).toBe(" (−800)");
    expect(goalDeficitText(-300)).toBe(" (+300)");
    expect(goalDeficitText(0)).toBe("");
  });
});
