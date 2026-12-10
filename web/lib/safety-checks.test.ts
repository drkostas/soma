import { describe, it, expect } from "vitest";
import { computeRefeedPressureScore } from "macro-engine-core";
import { rails, type RailDay, type RailsInput } from "./safety-checks";

const day = (date: string, over: Partial<RailDay> = {}): RailDay => ({
  date,
  status: "closed",
  coverage: 1,
  actual_calories: 1800,
  actual_protein: 150,
  tdee_used: 2500,
  target_calories: 1700,
  deficit_used: 800,
  is_diet_break: false,
  is_refeed: false,
  ...over,
});

/** Dates counting back from 10 Dec 2026: back(1) is 9 Dec. */
const back = (n: number) => new Date(Date.UTC(2026, 11, 10 - n)).toISOString().slice(0, 10);

const base = (over: Partial<RailsInput> = {}): RailsInput => ({
  weighIns: [],
  days: [],
  weightKg: 75,
  tier: "T2",
  mode: "standard",
  deficitPhaseStart: null,
  today: "2026-12-10",
  ...over,
});

describe("rails", () => {
  it("says unknown for every rail with nothing recorded, never green", () => {
    const r = rails(base());
    expect(r.rate.status).toBe("unknown");
    expect(r.protein.status).toBe("unknown");
    expect(r.counter).toEqual({ status: "unknown", days: null, thresholds: null, daysCounted: 0 });
  });

  it("counts a closed day with nothing logged as no data, not as a day of zero intake", () => {
    const r = rails(base({ days: [day(back(1), { coverage: 0, actual_calories: 0, actual_protein: 0 })] }));
    expect(r.protein.status).toBe("unknown");
    expect(r.counter.status).toBe("unknown");
  });

  it("judges the weekly loss on dated weigh-ins against the tier's cap", () => {
    // 0.15 kg a day at 73 kg is 1.44% a week, over T2's 1.0% hard cap in both windows.
    const weighIns = Array.from({ length: 8 }, (_, i) => ({ date: back(14 - i * 2), weightKg: 75 - 0.15 * (14 - (14 - i * 2)) }));
    const r = rails(base({ weighIns, deficitPhaseStart: "2026-10-01" }));
    expect(r.rate.status).toBe("red");
    expect(r.rate.cutStartKnown).toBe(true);
  });

  it("does not hold back the first two weeks when the cut's start is unknown, and says so", () => {
    const weighIns = Array.from({ length: 8 }, (_, i) => ({ date: back(14 - i * 2), weightKg: 75 - 0.15 * i * 2 }));
    const r = rails(base({ weighIns }));
    expect(r.rate.status).not.toBe("suppressed");
    expect(r.rate.cutStartKnown).toBe(false);
  });

  it("does not judge a loss rate outside a deficit mode", () => {
    expect(rails(base({ mode: "maintenance", weighIns: [{ date: back(1), weightKg: 75 }] })).rate.status).toBe("not_cutting");
  });

  it("turns amber after three logged days in a row under 1.6 g per kg of protein", () => {
    const days = [back(4), back(3), back(2), back(1)].map((d, i) => day(d, { actual_protein: i === 0 ? 150 : 100 }));
    const r = rails(base({ days }));
    expect(r.protein).toMatchObject({ status: "amber", floorG: 120, daysBelowFloor: 3, daysCounted: 4 });
  });

  it("reads protein only from the last seven days", () => {
    expect(rails(base({ days: [day(back(8), { actual_protein: 50 })] })).protein.status).toBe("unknown");
  });

  it("counts deficit days over the logged days and classes them by the average deficit", () => {
    // 30 logged days at 1800 against 2500 (28% under): the thresholds move 28 days earlier.
    const days = Array.from({ length: 30 }, (_, i) => day(back(30 - i)));
    const r = rails(base({ days }));
    expect(r.counter.days).toBe(30);
    expect(r.counter.thresholds).toEqual({ softWarnDays: 28, strongRecommendDays: 56, hardStopDays: 84 });
    expect(r.counter.status).toBe("warn");
  });

  it("leaves out logged days from before a gap, which belong to an earlier cut", () => {
    // Logged in September, nothing since: the current cut has no logged days.
    const days = [day("2026-09-10"), day("2026-09-11")];
    expect(rails(base({ days })).counter.status).toBe("unknown");
  });
});


describe("plateau and refeed", () => {
  // Weigh-ins every 3 days for 30 days at 75 kg: flat.
  const flat = Array.from({ length: 11 }, (_, i) => ({ date: back(30 - i * 3), weightKg: 75 }));

  it("judges no plateau without a TDEE estimate from logged days", () => {
    expect(rails(base({ plateauWeighIns: flat, tdeeStable: null })).plateau.status).toBe("unknown");
    expect(rails(base({ plateauWeighIns: flat, tdeeStable: false })).plateau.status).toBe("unknown");
  });

  it("finds a plateau in flat weigh-ins with a steady TDEE", () => {
    const p = rails(base({ plateauWeighIns: flat, tdeeStable: true })).plateau;
    expect(p).toMatchObject({ status: "plateau", type: "intake_creep", daysStalled: 30 });
  });

  it("judges nothing from too few weigh-ins", () => {
    expect(rails(base({ plateauWeighIns: flat.slice(-5), tdeeStable: true })).plateau.status).toBe("unknown");
  });

  it("scores refeed pressure only for a logged cut", () => {
    expect(rails(base()).refeed).toEqual({ pressure: null, suggested: false, targets: null });
    // 60 logged deficit days, a 30-day stall, HRV 10% under baseline, readiness 50, tier T2, no loss.
    const days = Array.from({ length: 60 }, (_, i) => day(back(60 - i)));
    const r = rails(base({ days, plateauWeighIns: flat, tdeeStable: true, hrvTrendPct: -10, readinessAvg: 50 }));
    const expected = Math.round(computeRefeedPressureScore({
      deficitDays: r.counter.days!, weightStallDays: 30, hrv7dTrendPct: -10, readinessAvg: 50, bfTier: "T2", weightLossVelocityPctPerWk: 0,
    }));
    expect(r.refeed).toMatchObject({ pressure: expected, suggested: expected >= 60 });
  });

  it("suggests a refeed from a pressure of 60", () => {
    const days = Array.from({ length: 60 }, (_, i) => day(back(60 - i)));
    const r = rails(base({ days, plateauWeighIns: flat, tdeeStable: true, hrvTrendPct: -20, readinessAvg: 30, tdee: 2500 }));
    expect(r.refeed.pressure).toBeGreaterThanOrEqual(60);
    expect(r.refeed.suggested).toBe(true);
    // At maintenance: 2500 kcal, protein 2.0, carbs 7.0 and fat 0.7 g per kg of 75 kg.
    expect(r.refeed.targets).toMatchObject({ kcal: 2500, proteinG: 150, carbsG: 525, fatG: 53 });
  });

  it("credits a refeed day against the deficit-day counter", () => {
    const days = Array.from({ length: 30 }, (_, i) => day(back(30 - i)));
    const withRefeed = days.map((d, i) => (i === 20 ? { ...d, is_refeed: true, actual_calories: 2600 } : d));
    const plain = rails(base({ days })).counter.days!;
    expect(rails(base({ days: withRefeed })).counter.days).toBeLessThan(plain);
  });
});
