import { describe, it, expect } from "vitest";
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

