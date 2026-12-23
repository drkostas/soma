import { describe, it, expect } from "vitest";
import { alcoholText, entryText, lessText, lowSodiumText, ml, parseSodium, sodiumNote, sodiumTargetText, targetWhyText, waterPct, type HydrationDay } from "./hydration";

const day = (over: Partial<HydrationDay> = {}): HydrationDay => ({
  date: "2026-12-11",
  entries: [],
  alcohol: [],
  totals: { volumeMl: 1500, ethanolG: 0, caffeineMg: 190, effectiveMl: 1500 },
  addedSodiumMg: 0,
  sweatMl: 800,
  weightKg: 80,
  water: { beverageMl: 2240, totalMl: 2800 },
  sodiumTargetMg: 2260,
  ...over,
});

describe("ml", () => {
  it("writes millilitres under a litre and litres from one up", () => {
    expect(ml(250)).toBe("250 mL");
    expect(ml(1000)).toBe("1.0 L");
    expect(ml(1500)).toBe("1.5 L");
    expect(ml(2240)).toBe("2.24 L");
  });
});

describe("the water target", () => {
  it("fills the bar against the water to drink, and stops at full", () => {
    expect(waterPct(day())).toBe(67);
    expect(waterPct(day({ totals: { volumeMl: 5000, ethanolG: 0, caffeineMg: 0, effectiveMl: 5000 } }))).toBe(100);
    expect(waterPct(day({ water: null }))).toBe(0);
  });

  it("says why the target is what it is, and nothing without a weigh-in", () => {
    expect(targetWhyText(day())).toBe("2.24 L to drink is 28 mL per kg at 80 kg. Food brings it to about 2.8 L in all.");
    expect(targetWhyText(day({ weightKg: null, water: null }))).toBeNull();
  });

  it("names what took water off the drinks, and says nothing when nothing did", () => {
    expect(lessText(day())).toBeNull();
    const d = day({ totals: { volumeMl: 2000, ethanolG: 28, caffeineMg: 700, effectiveMl: 1620 } });
    expect(lessText(d)).toBe("2.0 L drunk, 380 mL less for 28 g of alcohol and caffeine past 500 mg (700 mg).");
    const beer = day({ totals: { volumeMl: 830, ethanolG: 13, caffeineMg: 0, effectiveMl: 700 } });
    expect(lessText(beer)).toBe("830 mL drunk, 130 mL less for 13 g of alcohol.");
  });
});

describe("the day's drinks", () => {
  it("writes each drink with its caffeine and added sodium", () => {
    expect(entryText({ id: 1, loggedAt: "", kind: "coffee", volumeMl: 250, caffeineMg: 95, sodiumMg: 0 })).toBe("Coffee 250 mL, 95 mg caffeine");
    expect(entryText({ id: 2, loggedAt: "", kind: "water", volumeMl: 500, caffeineMg: 0, sodiumMg: 300 })).toBe("Water 500 mL, 300 mg sodium");
    expect(alcoholText({ name: "Beer", volumeMl: 330, ethanolG: 13 })).toBe("Beer 330 mL from the drinks log, 13 g alcohol");
  });
});

describe("the sodium target", () => {
  it("adds the sweat Garmin estimated to the resting 1,500 mg", () => {
    expect(sodiumTargetText(day())).toBe("2,260 mg");
    expect(sodiumNote(day())).toBe(
      "1,500 mg at rest plus 950 mg per litre of the 800 mL Garmin estimates your activities sweated. Food's sodium is not tracked, so only sodium added to drinks is counted.",
    );
  });

  it("says when Garmin has no sweat figure, or there was no activity", () => {
    expect(sodiumNote(day({ sweatMl: null }))).toMatch(/^1,500 mg at rest\. Garmin has no sweat figure for this day yet\. /);
    expect(sodiumNote(day({ sweatMl: 0 }))).toMatch(/^1,500 mg at rest, with no sweat from an activity on this day\. /);
  });

  it("counts only sodium added to drinks, never food's", () => {
    expect(sodiumNote(day({ addedSodiumMg: 1200 }))).toMatch(/only sodium added to drinks is counted \(1,200 mg so far\)\.$/);
  });

  it("takes an empty box as no sodium and refuses what is not a whole number of mg", () => {
    expect(parseSodium("")).toEqual({ ok: true, mg: 0 });
    expect(parseSodium(" 300 ")).toEqual({ ok: true, mg: 300 });
    expect(parseSodium("abc").ok).toBe(false);
    expect(parseSodium("-5").ok).toBe(false);
    expect(parseSodium("2.5").ok).toBe(false);
  });
});

describe("the warning for a lot of water with little sodium", () => {
  it("says what was logged and what to do, and nothing on any other day", () => {
    const text = lowSodiumText(day({ lowSodium: { hours: 4.2, waterMlPerHour: 1200, sodiumMgPerHour: 50 } }));
    expect(text).toContain("You logged 1.2 L and 50 mg of sodium an hour during 4.2 hours of activity.");
    expect(text).toContain("add salt");
    expect(lowSodiumText(day({ lowSodium: null }))).toBeNull();
    expect(lowSodiumText(day())).toBeNull();
  });
});
