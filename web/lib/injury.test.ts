import { describe, expect, it } from "vitest";
import { injuryGuidance, parseInjuryInput } from "./injury";

const strain = { id: 1, injuryDate: "2026-12-01", type: "strain" as const, notes: null };

describe("parseInjuryInput", () => {
  it("takes a type and a date up to today", () => {
    expect(parseInjuryInput({ type: "tendon", injury_date: "2026-12-10", notes: " left knee " }, "2026-12-11")).toEqual({
      ok: true,
      value: { injuryDate: "2026-12-10", type: "tendon", notes: "left knee" },
    });
  });

  it("refuses an unknown type, a malformed date and a date after today", () => {
    expect(parseInjuryInput({ type: "sprain", injury_date: "2026-12-10" }, "2026-12-11").ok).toBe(false);
    expect(parseInjuryInput({ type: "strain", injury_date: "10/12/2026" }, "2026-12-11").ok).toBe(false);
    expect(parseInjuryInput({ type: "strain", injury_date: "2026-12-12" }, "2026-12-11").ok).toBe(false);
  });
});

describe("injuryGuidance", () => {
  it("is acute for the first 10 days, subacute to 6 weeks, then chronic", () => {
    expect(injuryGuidance(strain, "2026-12-11", 74.5, null).phase).toBe("acute");
    expect(injuryGuidance(strain, "2026-12-12", 74.5, null).phase).toBe("subacute");
    expect(injuryGuidance(strain, "2027-01-12", 74.5, null).phase).toBe("subacute");
    expect(injuryGuidance(strain, "2027-01-13", 74.5, null).phase).toBe("chronic");
  });

  it("gives the type's protein, or the day's own when it is higher", () => {
    const g = injuryGuidance(strain, "2026-12-05", 74.5, 120);
    expect(g.proteinGPerKg).toBe(2.2);
    expect(g.proteinG).toBe(164);
    // 200 g at 74.5 kg is 2.7 g per kg, above the strain's 2.2.
    expect(injuryGuidance(strain, "2026-12-05", 74.5, 200).proteinGPerKg).toBe(2.7);
    expect(injuryGuidance({ ...strain, type: "severe" }, "2026-12-05", 74.5, 120).proteinGPerKg).toBe(2.5);
  });

  it("names the type's supplements", () => {
    expect(injuryGuidance({ ...strain, type: "tendon" }, "2026-12-05", 74.5, null).module.supplements).toEqual(["gelatin", "vitamin C"]);
  });

  it("gives no grams without a weigh-in", () => {
    const g = injuryGuidance(strain, "2026-12-05", null, 150);
    expect(g.proteinGPerKg).toBe(2.2);
    expect(g.proteinG).toBeNull();
  });
});
