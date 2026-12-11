import { describe, it, expect } from "vitest";
import { EMPTY_SCOFF, alertText, effortQuestion, effortValueText, scoreText, screeningBody, screeningOutcomeText, strainText, type CheckinDay } from "./checkin";

const day = (over: Partial<CheckinDay> = {}): CheckinDay => ({
  date: "2026-12-11",
  answers: { fatigue: 3, sleep: 2, stress: 4, soreness: 5 },
  score: { total: 14, quality: "moderate" },
  alert: { zScore: 0.4, alertLevel: "normal", baselineMean: 13.25 },
  historyDays: 20,
  sleepScore: 78,
  yesterday: { date: "2026-12-10", minutes: 55, rpe: 6 },
  week: { trainingDays: 4, rated: 4, strain: { total: 1460.4, monotony: 1.234, strain: 1802.2 } },
  screening: { due: false, lastOfferedOn: "2026-11-20", intervalDays: 30 },
  ...over,
});

describe("the readiness score", () => {
  it("gives the total with its quality, and nothing before the answers", () => {
    expect(scoreText(day())).toBe("14 (Moderate)");
    expect(scoreText(day({ answers: null, score: null }))).toBeNull();
  });

  it("compares with the usual range only from 14 check-ins", () => {
    expect(alertText(day())).toBe("Within your usual range (your average is 13.3).");
    expect(alertText(day({ alert: { zScore: 2.06, alertLevel: "high", baselineMean: 12 } }))).toBe(
      "Worse than usual (2.1 standard deviations above your average of 12.0).",
    );
    expect(alertText(day({ historyDays: 9 }))).toBe("It is compared with your usual range after 14 check-ins (9 so far).");
  });
});

describe("the week's training strain", () => {
  it("gives the strain only when every training day has an effort", () => {
    expect(strainText(day())).toBe("1802 (load 1460, monotony 1.2)");
    expect(strainText(day({ week: { trainingDays: 4, rated: 3, strain: null } }))).toBe("effort missing for 1 of 4 training days");
    expect(strainText(day({ week: { trainingDays: 0, rated: 0, strain: null } }))).toBe("no training");
  });

  it("asks about the day before's minutes, and shows the effort being set before the saved one", () => {
    expect(effortQuestion(55)).toBe("How hard did the 55 minutes of training the day before feel?");
    expect(effortValueText(8, 6)).toBe("8");
    expect(effortValueText(null, 6)).toBe("6");
    expect(effortValueText(null, null)).toBe("not given");
    expect(effortValueText(0, null)).toBe("0");
  });
});

describe("the monthly screening", () => {
  it("sends nothing until every question has an answer", () => {
    expect(screeningBody([1, null], { ...EMPTY_SCOFF })).toBeNull();
    const scoff = { sickAfterFull: false, worryControl: false, oneStone3mo: false, fatWhenThin: false, foodDominates: null };
    expect(screeningBody([0, 0], scoff)).toBeNull();
    expect(screeningBody([0, 2], { ...scoff, foodDominates: true })).toEqual({
      little_interest: 0,
      feeling_down: 2,
      scoff: { sickAfterFull: false, worryControl: false, oneStone3mo: false, fatWhenThin: false, foodDominates: true },
    });
  });

  it("says what the answers mean, and when the questions come back", () => {
    expect(screeningOutcomeText({ skipped: true, phq2: null, scoff: null }, 30)).toBe("Skipped. The questions come back in 30 days.");
    expect(screeningOutcomeText({ skipped: false, phq2: { score: 1, triggersPhq9: false }, scoff: { score: 0, flagged: false } }, 30)).toBe(
      "Saved. Nothing in the answers needs following up. The questions come back in 30 days.",
    );
    expect(screeningOutcomeText({ skipped: false, phq2: { score: 4, triggersPhq9: true }, scoff: { score: 2, flagged: true } }, 30)).toBe(
      "Your answers about mood are worth talking over with a doctor. Your answers about eating are worth talking over with a doctor. The questions come back in 30 days.",
    );
  });
});
