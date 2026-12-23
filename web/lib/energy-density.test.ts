import { describe, it, expect } from "vitest";
import type { QueryFn } from "@/lib/db";
import { energyDensityText, readEnergyDensity } from "./energy-density";

const iso = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
type Row = Record<string, unknown>;
/** Closed days, each 600 kcal under the watch's burn. */
const rows = (count: number, over: Row = {}): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    date: iso(i), status: "closed", closed_by: "user", actual_calories: 1900, logged_calories: 1850,
    target_calories: 1900, deficit_used: 600, garmin_burn: 2500, coverage: 1, ...over,
  }));
const sqlOf = (r: Row[]) => (() => Promise.resolve(r)) as unknown as QueryFn;
const weighIns = (count: number, density: number) => Array.from({ length: count }, (_, i) => ({ date: iso(i), weightKg: 80 - (i * 600) / density }));

describe("readEnergyDensity", () => {
  it("measures the person's own number on 28 logged days", async () => {
    expect(await readEnergyDensity(sqlOf(rows(28)), weighIns(28, 6500), iso(28))).toMatchObject({ kcalPerKg: 6500, source: "measured", days: 28 });
  });

  it("takes the plan's burn on a day the watch was not worn, and drops a day with neither", async () => {
    const noWatch = rows(28).map((r, i) => (i === 10 ? { ...r, garmin_burn: 300 } : r));
    expect((await readEnergyDensity(sqlOf(noWatch), weighIns(28, 6500), iso(28))).source).toBe("measured");
    const neither = noWatch.map((r, i) => (i === 10 ? { ...r, target_calories: null } : r));
    expect(await readEnergyDensity(sqlOf(neither), weighIns(28, 6500), iso(28))).toMatchObject({ source: "standard", loggedRun: 17 });
  });

  it("does not count a day that closed itself with meals missing", async () => {
    const auto = rows(28).map((r, i) => (i === 27 ? { ...r, closed_by: "auto", coverage: 0.5 } : r));
    expect(await readEnergyDensity(sqlOf(auto), weighIns(28, 6500), iso(28))).toMatchObject({ kcalPerKg: 7700, source: "standard", loggedRun: 0 });
  });

  it("asks only for finished days, and answers the usual number without the tables", async () => {
    const asked: unknown[] = [];
    const sql = ((_: TemplateStringsArray, ...values: unknown[]) => { asked.push(...values); return Promise.resolve([]); }) as unknown as QueryFn;
    await readEnergyDensity(sql, [], "2026-03-01");
    expect(asked).toEqual(["2025-03-01", "2026-03-01"]);
    const missing = (() => Promise.reject(Object.assign(new Error('relation "nutrition_day" does not exist'), { code: "42P01" }))) as unknown as QueryFn;
    expect((await readEnergyDensity(missing, [], "2026-03-01")).kcalPerKg).toBe(7700);
  });
});

describe("energyDensityText", () => {
  const standard = { kcalPerKg: 7700, source: "standard" as const, from: null, to: null, days: 0, loggedRun: 3 };
  it("says which number is used and what is missing for the person's own", () => {
    expect(energyDensityText(standard)).toBe(
      "1 kg is counted as 7,700 kcal, the usual figure. Your own number needs 28 days in a row with all food logged and a weigh-in every week. You have 3 so far.",
    );
    expect(energyDensityText({ ...standard, loggedRun: 40 })).toContain("could not be measured on your 40 logged days");
    expect(energyDensityText({ kcalPerKg: 6512, source: "measured", from: "2026-03-01", to: "2026-03-30", days: 30, loggedRun: 30 })).toBe(
      "1 kg of your weight is counted as 6,512 kcal, measured on your 30 logged days from 1 Mar to 30 Mar 2026.",
    );
    expect(energyDensityText({ kcalPerKg: 8581, source: "measured", from: "2025-12-24", to: "2026-12-22", days: 364, loggedRun: 364 })).toContain(
      "from 24 Dec 2025 to 22 Dec 2026.",
    );
  });
});
