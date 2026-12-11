import { describe, expect, it } from "vitest";
import { carbWater, creatineWater, type CarbDay } from "./water-weight";
import { anchorBodyFatPct } from "./body-composition";

const closed = (date: string, carbsG: number | null, extra: Partial<CarbDay> = {}): CarbDay => ({
  date,
  status: "closed",
  closedBy: "user",
  coverage: 1,
  carbsG,
  isRefeed: false,
  ...extra,
});

/** Five usual days at 210 g (2 to 6 Dec) and yesterday, 10 Dec, at 320 g. */
function week(yesterday: CarbDay | null = closed("2026-12-10", 320)): CarbDay[] {
  const days = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map((d) => closed(d, 210));
  return yesterday ? [...days, yesterday] : days;
}

describe("creatineWater", () => {
  it("takes the muscles as full without a start date (1.55% of the lean mass)", () => {
    expect(creatineWater(56.95, 5, null, "2026-12-11")).toEqual({ doseG: 5, startDate: null, waterKg: 0.88 });
  });

  it("fills over about a month from the start date at an ordinary dose", () => {
    expect(creatineWater(56.95, 5, "2026-12-04", "2026-12-11")?.waterKg).toBe(0.51);
  });

  it("is nothing without a dose or a lean mass", () => {
    expect(creatineWater(56.95, 0, null, "2026-12-11")).toBeNull();
    expect(creatineWater(56.95, null, null, "2026-12-11")).toBeNull();
    expect(creatineWater(null, 5, null, "2026-12-11")).toBeNull();
  });
});

describe("carbWater", () => {
  it("compares yesterday with the usual amount", () => {
    expect(carbWater(week(), "2026-12-11", 74.45)).toEqual({
      yesterdayCarbsG: 320,
      usualCarbsG: 210,
      usualDays: 5,
      carbDeltaG: 110,
      glycogenKg: 0.26,
      refeedOn: null,
      refeedKg: 0,
      lowKg: 74.3,
      highKg: 74.6,
    });
  });

  it("adds a refeed from the last two weeks", () => {
    const days = [...week(), closed("2026-12-09", 210, { isRefeed: true })];
    const r = carbWater(days, "2026-12-11", 74.45);
    expect(r?.refeedOn).toBe("2026-12-09");
    expect(r?.refeedKg).toBe(0.29);
    expect([r?.lowKg, r?.highKg]).toEqual([74.1, 74.8]);
  });

  it("leaves a refeed day out of the usual amount, because its water is counted on its own", () => {
    const days = [...week(), closed("2026-12-07", 600, { isRefeed: true })];
    const r = carbWater(days, "2026-12-11", 74.45);
    expect(r).toMatchObject({ usualCarbsG: 210, usualDays: 5, carbDeltaG: 110, refeedOn: "2026-12-07" });
  });

  it("is unknown when yesterday was not fully logged", () => {
    expect(carbWater(week(null), "2026-12-11", 74.45)).toBeNull();
    const partial = closed("2026-12-10", 320, { status: "closed", closedBy: "auto", coverage: 0.5 });
    expect(carbWater(week(partial), "2026-12-11", 74.45)).toBeNull();
  });

  it("needs five fully logged days for the usual amount, and skips the rest", () => {
    const days = week();
    days[0] = closed("2026-12-02", 900, { closedBy: "auto", coverage: 0.25 });
    expect(carbWater(days, "2026-12-11", 74.45)).toBeNull();
  });
});

describe("anchorBodyFatPct", () => {
  const scan = { measuredOn: "2026-12-01", method: "bia" as const, bodyFatPct: 20, weightKg: 80 };

  it("takes back the creatine water a clinic scan counts as lean mass", () => {
    expect(anchorBodyFatPct(scan, { doseG: 5, startDate: null })).toBe(21.7);
  });

  it("leaves a scan alone without creatine, or before creatine was started", () => {
    expect(anchorBodyFatPct(scan, { doseG: null, startDate: null })).toBe(20);
    expect(anchorBodyFatPct(scan, { doseG: 5, startDate: "2026-12-05" })).toBe(20);
    expect(anchorBodyFatPct(scan, null)).toBe(20);
  });

  it("uses every other method as measured", () => {
    expect(anchorBodyFatPct({ ...scan, method: "dexa" }, { doseG: 5, startDate: null })).toBe(20);
  });
});
