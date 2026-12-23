import { describe, expect, it } from "vitest";
import { buildHydrationDay, lowSodiumRisk, parseWaterInput, readLongActivities, readSweatMl, type WaterEntry } from "./hydration";

function entry(kind: WaterEntry["kind"], volumeMl: number, caffeineMg = 0, sodiumMg = 0): WaterEntry {
  return { id: 1, loggedAt: "2026-12-11T08:00:00.000Z", kind, volumeMl, caffeineMg, sodiumMg };
}

describe("parseWaterInput", () => {
  it("takes a drink with no added sodium", () => {
    expect(parseWaterInput({ kind: "water", volume_ml: 500 })).toEqual({
      ok: true,
      value: { kind: "water", volumeMl: 500, sodiumMg: 0 },
    });
  });

  it("takes added sodium", () => {
    expect(parseWaterInput({ kind: "water", volume_ml: 500, sodium_mg: 300 })).toEqual({
      ok: true,
      value: { kind: "water", volumeMl: 500, sodiumMg: 300 },
    });
  });

  it("refuses an unknown kind, a volume out of range, and negative sodium", () => {
    expect(parseWaterInput({ kind: "beer", volume_ml: 330 }).ok).toBe(false);
    expect(parseWaterInput({ kind: "water", volume_ml: 0 }).ok).toBe(false);
    expect(parseWaterInput({ kind: "water", volume_ml: 5001 }).ok).toBe(false);
    expect(parseWaterInput({ kind: "water", volume_ml: 250.5 }).ok).toBe(false);
    expect(parseWaterInput({ kind: "water", volume_ml: 250, sodium_mg: -1 }).ok).toBe(false);
    expect(parseWaterInput(null).ok).toBe(false);
  });
});

describe("buildHydrationDay", () => {
  const base = { date: "2026-12-11", alcohol: [], sweatMl: 0, weightKg: 74.45 };

  it("targets 28 mL per kg from drinks at the day's weight", () => {
    const day = buildHydrationDay({ ...base, entries: [] });
    expect(day.water).toEqual({ beverageMl: 2085, totalMl: 2606 });
    expect(day.totals.effectiveMl).toBe(0);
  });

  it("has no water target without a weigh-in, never a stand-in weight", () => {
    expect(buildHydrationDay({ ...base, weightKg: null, entries: [] }).water).toBeNull();
  });

  it("judges the caffeine allowance on the day's coffee", () => {
    const cup = entry("coffee", 250, 95);
    const day = buildHydrationDay({ ...base, entries: [cup, cup, cup, cup, cup, cup] });
    expect(day.totals.caffeineMg).toBe(570);
    expect(day.totals.effectiveMl).toBe(1465);
  });

  it("takes the alcohol of the drink log off the water", () => {
    const day = buildHydrationDay({
      ...base,
      entries: [entry("water", 1500)],
      alcohol: [{ name: "Regular Beer", volumeMl: 355, ethanolG: 14 }],
    });
    expect(day.totals.volumeMl).toBe(1855);
    expect(day.totals.effectiveMl).toBe(1715);
  });

  it("adds 950 mg of sodium per litre of the day's sweat", () => {
    expect(buildHydrationDay({ ...base, sweatMl: 509, entries: [] }).sodiumTargetMg).toBe(1984);
    expect(buildHydrationDay({ ...base, sweatMl: 0, entries: [] }).sodiumTargetMg).toBe(1500);
  });

  it("uses the rest target when the sweat is unknown, and says it is unknown", () => {
    const day = buildHydrationDay({ ...base, sweatMl: null, entries: [] });
    expect(day.sodiumTargetMg).toBe(1500);
    expect(day.sweatMl).toBeNull();
  });

  it("counts only the sodium added to drinks", () => {
    const day = buildHydrationDay({ ...base, entries: [entry("water", 500, 0, 300), entry("tea", 250, 47)] });
    expect(day.addedSodiumMg).toBe(300);
  });
});

function sweatDb(rows: { sweat: string | null }[]) {
  return ((strings: TemplateStringsArray) => {
    expect(strings.join("?")).toContain("hydration_data");
    return Promise.resolve(rows);
  }) as never;
}

describe("readSweatMl", () => {
  it("reads Garmin's figure", async () => {
    expect(await readSweatMl(sweatDb([{ sweat: "509" }]), "2026-12-09")).toBe(509);
  });

  it("is 0 on a day Garmin recorded with no sweat figure, which is a day with no activity", async () => {
    expect(await readSweatMl(sweatDb([{ sweat: null }]), "2026-12-10")).toBe(0);
  });

  it("is unknown when Garmin has no row for the day", async () => {
    expect(await readSweatMl(sweatDb([]), "2026-12-12")).toBeNull();
  });
});

describe("lowSodiumRisk", () => {
  const start = Date.parse("2026-12-11T08:00:00.000Z");
  const hike = { startMs: start, seconds: 4 * 3600 };
  const at = (hour: number, volumeMl: number, sodiumMg = 0): WaterEntry => ({
    ...entry("water", volumeMl, 0, sodiumMg),
    loggedAt: new Date(start + hour * 3600 * 1000).toISOString(),
  });

  it("warns from a litre an hour with little sodium over three hours or more", () => {
    expect(lowSodiumRisk([at(1, 2000), at(3, 2000, 400)], [hike])).toEqual({ hours: 4, waterMlPerHour: 1000, sodiumMgPerHour: 100 });
  });

  it("does not warn just under a litre an hour, with enough sodium, or under three hours", () => {
    expect(lowSodiumRisk([at(1, 3990)], [hike])).toBeNull();
    expect(lowSodiumRisk([at(1, 4000, 800)], [hike])).toBeNull();
    expect(lowSodiumRisk([at(1, 4000)], [{ startMs: start, seconds: 2.9 * 3600 }])).toBeNull();
  });

  it("counts a drink logged up to an hour after the end, and none from before the start", () => {
    expect(lowSodiumRisk([at(4.9, 4000)], [hike])?.waterMlPerHour).toBe(1000);
    expect(lowSodiumRisk([at(5.1, 4000)], [hike])).toBeNull();
    expect(lowSodiumRisk([at(-0.1, 4000)], [hike])).toBeNull();
  });

  it("is null on a day with no long activity", () => {
    expect(lowSodiumRisk([at(1, 5000)], [])).toBeNull();
    expect(buildHydrationDay({ date: "2026-12-11", alcohol: [], sweatMl: 0, weightKg: 74, entries: [at(1, 5000)] }).lowSodium).toBeNull();
  });
});

describe("readLongActivities", () => {
  it("reads Garmin's start as UTC and leaves out a row without one", async () => {
    const sql = (() => Promise.resolve([{ start: "2026-12-11 08:00:00", seconds: 14400 }, { start: null, seconds: 14400 }])) as never;
    expect(await readLongActivities(sql, "2026-12-11")).toEqual([{ startMs: Date.parse("2026-12-11T08:00:00.000Z"), seconds: 14400 }]);
  });
});
