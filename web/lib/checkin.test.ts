import { describe, expect, it } from "vitest";
import { parseCheckinInput, parseScreeningInput, sleepScore, weekStrain, type StrainDay } from "./checkin";

function day(date: string, minutes: number, rpe: number | null): StrainDay {
  return { date, minutes, rpe };
}

describe("parseCheckinInput", () => {
  it("takes four answers from 1 to 7 and an optional effort", () => {
    expect(parseCheckinInput({ fatigue: 2, sleep: 3, stress: 1, soreness: 4 })).toEqual({
      ok: true,
      value: { answers: { fatigue: 2, sleep: 3, stress: 1, soreness: 4 }, rpe: null },
    });
    expect(parseCheckinInput({ fatigue: 2, sleep: 3, stress: 1, soreness: 4, rpe: 7 })).toMatchObject({ ok: true, value: { rpe: 7 } });
  });

  it("refuses an answer outside 1 to 7, a fraction, a missing answer and an effort above 10", () => {
    expect(parseCheckinInput({ fatigue: 0, sleep: 3, stress: 1, soreness: 4 }).ok).toBe(false);
    expect(parseCheckinInput({ fatigue: 2.5, sleep: 3, stress: 1, soreness: 4 }).ok).toBe(false);
    expect(parseCheckinInput({ fatigue: 2, sleep: 3, stress: 1 }).ok).toBe(false);
    expect(parseCheckinInput({ fatigue: 2, sleep: 3, stress: 1, soreness: 4, rpe: 11 }).ok).toBe(false);
  });
});

describe("weekStrain", () => {
  const week = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];

  it("is unknown while a training day has no effort, never counted as zero", () => {
    const w = weekStrain(week.map((d, i) => day(d, i % 2 ? 60 : 0, i === 5 ? null : 6)));
    expect(w.trainingDays).toBe(3);
    expect(w.rated).toBe(2);
    expect(w.strain).toBeNull();
  });

  it("is effort times minutes, with monotony, when every training day has an effort", () => {
    // Three 60-minute sessions at 6 and four rest days: 1,080 in all.
    const w = weekStrain(week.map((d, i) => day(d, i % 2 ? 60 : 0, i % 2 ? 6 : null)));
    expect(w.strain?.total).toBe(1080);
    // mean 154.29, population SD 178.16, so monotony 0.866 and strain 935.
    expect(w.strain?.monotony).toBeCloseTo(0.866, 3);
    expect(Math.round(w.strain?.strain ?? 0)).toBe(935);
  });

  it("is zero for a week with no training, with no effort asked", () => {
    const w = weekStrain(week.map((d) => day(d, 0, null)));
    expect(w).toMatchObject({ trainingDays: 0, rated: 0, strain: { total: 0, monotony: 0, strain: 0 } });
  });
});

describe("sleepScore", () => {
  it("combines duration, deep sleep and Garmin's score", () => {
    // The night of 9 Dec 2026: 6 h 22 min (45.6), 1 h 35 min deep (100), Garmin 76, so 22.8 + 25 + 19.
    expect(sleepScore({ total: 22920, deep: 5700, garmin: 76 })).toBe(67);
  });

  it("is null without a night or without Garmin's own score", () => {
    expect(sleepScore(null)).toBeNull();
    expect(sleepScore({ total: null, deep: null, garmin: null })).toBeNull();
    expect(sleepScore({ total: 29400, deep: 5040, garmin: null })).toBeNull();
  });
});

describe("parseScreeningInput", () => {
  const scoff = { sickAfterFull: false, worryControl: false, oneStone3mo: false, fatWhenThin: false, foodDominates: true };

  it("takes a skip", () => {
    expect(parseScreeningInput({ skipped: true })).toEqual({ ok: true, value: { skipped: true } });
  });

  it("takes every answer", () => {
    expect(parseScreeningInput({ little_interest: 1, feeling_down: 0, scoff })).toEqual({
      ok: true,
      value: { skipped: false, littleInterest: 1, feelingDown: 0, scoff },
    });
  });

  it("refuses a PHQ-2 answer outside 0 to 3 and a missing SCOFF answer", () => {
    expect(parseScreeningInput({ little_interest: 4, feeling_down: 0, scoff }).ok).toBe(false);
    expect(parseScreeningInput({ little_interest: 1, feeling_down: 0, scoff: { ...scoff, foodDominates: undefined } }).ok).toBe(false);
  });
});
