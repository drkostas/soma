import { describe, it, expect } from "vitest";
import { emptyForm, measurementBody, measurementText, nowText, sourceText, waterLines, type Composition } from "./body-fat";

const measured: Composition = {
  weightKg: 80.4,
  weighedOn: "2026-12-11",
  bodyFatPct: 18.9,
  bodyFatSource: "measured",
  ffmKg: 65.2,
  measurement: { measuredOn: "2026-10-02", method: "dexa", bodyFatPct: 20.1, usedBodyFatPct: 20.1, weightKg: 82.0, weeksSince: 10, fatSigmaKg: 1.1 },
};

describe("where the body fat comes from", () => {
  it("gives the body fat now with the fat-free mass, and nothing without one", () => {
    expect(nowText(measured)).toBe("18.9%, fat-free mass 65.2 kg");
    expect(nowText({ ...measured, ffmKg: null })).toBe("18.9%");
    expect(nowText({ ...measured, bodyFatPct: null })).toBeNull();
    expect(nowText(null)).toBeNull();
  });

  it("moves a measurement to the day's weight by Forbes's rule, in words", () => {
    expect(sourceText(measured)).toBe(
      "Measured 20.1% by DEXA scan on 2 Oct 2026 at 82 kg. At 80.4 kg, Forbes's rule splits the change into fat and fat-free mass, so the body fat is now 18.9%. The fat mass is known to about 1.1 kg.",
    );
  });

  it("says a clinic scan's creatine water was taken off, and widens an old measurement", () => {
    const bia = { ...measured, measurement: { ...measured.measurement!, method: "bia", bodyFatPct: 17, usedBodyFatPct: 18.2, weeksSince: 15.6 } };
    const s = sourceText(bia);
    expect(s.startsWith("A clinic scan counts the water creatine holds in the muscles as lean mass, so its 17% is taken as 18.2%. Measured 18.2% by Clinic scan (bioimpedance)")).toBe(true);
    expect(s.endsWith("The fat mass is known to about 1.1 kg, wider because the measurement is 16 weeks old.")).toBe(true);
  });

  it("names the profile's estimate, and says when there is no body fat at all", () => {
    expect(sourceText({ ...measured, bodyFatSource: "profile", bodyFatPct: 20, measurement: null })).toBe(
      "20% is the profile's estimate, held at every weight. A measurement replaces it, and from then on the body fat follows the weight.",
    );
    expect(sourceText({ ...measured, bodyFatPct: null, bodyFatSource: null, measurement: null })).toBe(
      "No body fat yet. Add a measurement, or set an estimate in the profile.",
    );
  });
});

describe("the water in the weight", () => {
  it("counts creatine's water as lean mass, and carbohydrate's as a range on the weigh-in", () => {
    const lines = waterLines(
      {
        creatine: { doseG: 5, startDate: "2026-09-01", waterKg: 1.04 },
        carbs: { yesterdayCarbsG: 320, usualCarbsG: 220, usualDays: 14, carbDeltaG: 100, glycogenKg: 0.4, refeedOn: "2026-12-10", refeedKg: 0.3, lowKg: 79.6, highKg: 80.4 },
      },
      80.4,
    );
    expect(lines).toEqual([
      "About 1.0 kg of the 80.4 kg is water that creatine (5 g a day) holds in the muscles. It is lean mass, not fat.",
      "Yesterday you ate 320 g of carbohydrate, 100 g more than your usual 220 g. The body stores water with it, so the scale reads about 0.4 kg higher than it otherwise would, and the refeed on 10 Dec 2026 adds about 0.3 kg. Water this size can move the scale either way, so read this weigh-in as 79.6 to 80.4 kg.",
    ]);
  });

  it("says less and lower after a low-carbohydrate day, and nothing without creatine or carbs", () => {
    const [line] = waterLines(
      { creatine: null, carbs: { yesterdayCarbsG: 120, usualCarbsG: 220, usualDays: 14, carbDeltaG: -100, glycogenKg: -0.4, refeedOn: null, refeedKg: 0, lowKg: 79.8, highKg: 80.6 } },
      80.2,
    );
    expect(line).toContain("100 g less than your usual 220 g");
    expect(line).toContain("about 0.4 kg lower than it otherwise would.");
    expect(waterLines({ creatine: { doseG: 5, startDate: null, waterKg: 0 }, carbs: null }, 80)).toEqual([]);
  });
});

describe("a new measurement", () => {
  it("sends a tape measurement's girths and any other's percentage, as the web card does", () => {
    const form = { ...emptyForm("2026-12-11"), neck_cm: " 38 ", waist_cm: "86", body_fat_pct: "21.5", notes: "  " };
    expect(measurementBody("navy", form)).toEqual({ measured_on: "2026-12-11", method: "navy", notes: null, weight_kg: null, neck_cm: "38", waist_cm: "86", hip_cm: null });
    expect(measurementBody("dexa", { ...form, weight_kg: "81", notes: "clinic" })).toEqual({
      measured_on: "2026-12-11", method: "dexa", notes: "clinic", weight_kg: "81", body_fat_pct: "21.5",
    });
  });

  it("writes a saved measurement by its method's name", () => {
    expect(measurementText({ id: 1, measuredOn: "2026-10-02", method: "caliper", bodyFatPct: 19.5, weightKg: 81, notes: null })).toBe("19.5% by Skinfold calipers at 81 kg");
    expect(measurementText({ id: 2, measuredOn: "2026-10-02", method: "nhanes", bodyFatPct: 22, weightKg: 81, notes: null })).toBe("22% by Formula estimate at 81 kg");
  });
});
