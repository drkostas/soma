import { describe, it, expect } from "vitest";
import { composition, parseMeasurementInput, profileCreatine } from "./body-composition";

const male = { heightCm: 177, sex: "male" as const };

describe("composition from the profile", () => {
  it("derives the fat-free mass from the latest weigh-in at the profile's body fat", () => {
    const c = composition({ date: "2026-12-03", weightKg: 74.45 }, 23.5)!;
    expect(c).toEqual({ weightKg: 74.45, weighedOn: "2026-12-03", bodyFatPct: 23.5, bodyFatSource: "profile", ffmKg: 57, measurement: null });
  });

  it("follows the weight: the same body fat at a lower weight is less fat-free mass", () => {
    expect(composition({ date: "2026-12-03", weightKg: 70 }, 23.5)!.ffmKg).toBe(53.6);
  });

  it("has no fat-free mass without a body fat, rather than a stand-in", () => {
    const c = composition({ date: "2026-12-03", weightKg: 74.45 }, null)!;
    expect(c.bodyFatPct).toBeNull();
    expect(c.bodyFatSource).toBeNull();
    expect(c.ffmKg).toBeNull();
    expect(composition({ date: "2026-12-03", weightKg: 74.45 }, 0)!.ffmKg).toBeNull();
  });

  it("is null without a weigh-in", () => {
    expect(composition(null, 23.5)).toBeNull();
  });
});

describe("composition from a measurement", () => {
  const dexa = { measuredOn: "2026-11-01", method: "dexa" as const, bodyFatPct: 22, weightKg: 76 };

  it("is the measurement itself at the weight it was measured at", () => {
    const c = composition({ date: "2026-11-01", weightKg: 76 }, 23.5, dexa)!;
    expect(c.bodyFatSource).toBe("measured");
    expect(c.bodyFatPct).toBe(22);
    expect(c.ffmKg).toBe(59.3);
    expect(c.measurement).toMatchObject({ weeksSince: 0, fatSigmaKg: 1 });
  });

  it("splits a loss by Forbes's rule, so the body fat falls and the fat-free mass falls a little", () => {
    // 4 kg down from 76 kg at 22% (16.7 kg of fat, 59.3 kg fat-free). Forbes's rule takes 10.4 / (10.4 + fat)
    // of each kilogram from the fat-free mass, 0.38 at the start and more as the fat falls, so 1.6 kg of
    // the 4 come from it: 57.7 kg fat-free and 19.9% body fat. One step at 0.38 would give 57.75.
    const c = composition({ date: "2026-12-06", weightKg: 72 }, 23.5, dexa)!;
    expect(c.bodyFatPct).toBeCloseTo(19.9, 1);
    expect(c.ffmKg).toBeCloseTo(57.7, 1);
    expect(c.measurement?.weeksSince).toBe(5);
  });

  it("grows its uncertainty once the measurement is more than 12 weeks old", () => {
    const c = composition({ date: "2027-03-28", weightKg: 76 }, 23.5, dexa)!;
    // 21 weeks: 1.0 kg for DEXA plus 0.1 kg for each week past 12.
    expect(c.measurement?.fatSigmaKg).toBe(1.9);
  });

  it("is not used for the profile's body fat when there is none", () => {
    expect(composition({ date: "2026-12-06", weightKg: 72 }, null, dexa)!.bodyFatSource).toBe("measured");
  });
});

describe("parseMeasurementInput", () => {
  it("takes a body fat for a scan", () => {
    expect(parseMeasurementInput({ measured_on: "2026-12-10", method: "dexa", body_fat_pct: 21.4 }, "2026-12-11", male)).toMatchObject({
      ok: true,
      value: { method: "dexa", bodyFatPct: 21.4, weightKg: null },
    });
  });

  it("works out a tape measurement from the neck, the waist and the profile's height", () => {
    const r = parseMeasurementInput({ measured_on: "2026-12-10", method: "navy", neck_cm: 38, waist_cm: 86 }, "2026-12-11", male);
    expect(r.ok).toBe(true);
    // 86.010 log10(47.2/2.54... in inches) - 70.041 log10(177/2.54) + 36.76
    if (r.ok) expect(r.value.bodyFatPct).toBeCloseTo(17.5, 0);
  });

  it("refuses a tape measurement without the neck, or without a height in the profile", () => {
    expect(parseMeasurementInput({ measured_on: "2026-12-10", method: "navy", waist_cm: 86 }, "2026-12-11", male).ok).toBe(false);
    expect(parseMeasurementInput({ measured_on: "2026-12-10", method: "navy", neck_cm: 38, waist_cm: 86 }, "2026-12-11", { heightCm: null, sex: "male" }).ok).toBe(false);
  });

  it("refuses an unknown method, a day after today and a body fat out of range", () => {
    expect(parseMeasurementInput({ measured_on: "2026-12-10", method: "scale", body_fat_pct: 21 }, "2026-12-11", male).ok).toBe(false);
    expect(parseMeasurementInput({ measured_on: "2026-12-12", method: "dexa", body_fat_pct: 21 }, "2026-12-11", male).ok).toBe(false);
    expect(parseMeasurementInput({ measured_on: "2026-12-10", method: "dexa", body_fat_pct: 80 }, "2026-12-11", male).ok).toBe(false);
  });
});

describe("creatine from the profile", () => {
  const weighIn = { date: "2026-12-03", weightKg: 80 };
  const scan = { measuredOn: "2026-12-03", method: "bia" as const, bodyFatPct: 18, weightKg: 80 };

  it("ignores the column's default dose when no start date was entered", () => {
    const creatine = profileCreatine({ creatine_dose_g: 5, creatine_start_date: null });
    expect(creatine).toBeNull();
    expect(composition(weighIn, null, scan, creatine)!.bodyFatPct).toBe(18);
  });

  it("corrects a scan for creatine that was entered with its start date", () => {
    const creatine = profileCreatine({ creatine_dose_g: 5, creatine_start_date: "2026-06-01" });
    expect(creatine).toEqual({ doseG: 5, startDate: "2026-06-01" });
    expect(composition(weighIn, null, scan, creatine)!.bodyFatPct).toBeGreaterThan(19);
  });

  it("is null without a profile", () => {
    expect(profileCreatine(undefined)).toBeNull();
  });
});
