import { describe, it, expect } from "vitest";
import { composition } from "./body-composition";

describe("composition", () => {
  it("derives the fat-free mass from the latest weigh-in at the profile's body fat", () => {
    const c = composition({ date: "2026-12-03", weightKg: 74.45 }, 23.5)!;
    expect(c).toEqual({ weightKg: 74.45, weighedOn: "2026-12-03", bodyFatPct: 23.5, bodyFatSource: "profile", ffmKg: 57 });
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
