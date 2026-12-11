import { describe, it, expect } from "vitest";
import {
  kg, milestoneWhen, monthInitial, monthShare, monthText, streakText, weekStats, weekTitle, windowEmpty, windowStats, yearEmpty, yearStats,
  type WeekReview, type WindowReview, type YearReview,
} from "./reviews";

const week: WeekReview = {
  weekStart: "2026-12-05", weekEnd: "2026-12-11", daysTotal: 7, daysClosed: 5, adherencePct: 80, avgKcal: 2140,
  avgProteinG: 162, avgProteinGPerKg: 2.03, trainingDays: 4, weightDeltaKg: -0.6, grade: "B", takeaway: "Solid week.",
};

describe("the week", () => {
  it("names the 7 days and gives their figures", () => {
    expect(weekTitle(week)).toBe("Last 7 days, 5 Dec to 11 Dec");
    expect(weekStats(week)).toEqual([
      { label: "Days fully logged", value: "5 of 7" },
      { label: "On target (within 10%)", value: "80% of fully logged days" },
      { label: "Eaten on average", value: "2140 kcal" },
      { label: "Protein on average", value: "162 g (2.0 g/kg)" },
      { label: "Training days", value: "4" },
      { label: "Weight", value: "down 0.6 kg" },
    ]);
  });

  it("gives no figures for a week with nothing fully logged, rather than zeros", () => {
    expect(weekStats({ ...week, daysClosed: 0 })).toBeNull();
    const rows = weekStats({ ...week, avgProteinGPerKg: null, weightDeltaKg: null })!;
    expect(rows[3].value).toBe("162 g");
    expect(rows[5].value).toBe("fewer than 2 weigh-ins");
  });

  it("writes a weight change with its direction", () => {
    expect(kg(-1.24)).toBe("down 1.2 kg");
    expect(kg(0.4)).toBe("up 0.4 kg");
    expect(kg(0)).toBe("no change");
  });
});

const win: WindowReview = {
  windowDays: 30, daysTotal: 30, daysClosed: 22, weightDeltaKg: -1.8, weightDeltaPerWeek: -0.42, adherenceAvgPct: 77, avgDailyDeficit: 410, trainingDays: 16,
};

describe("several weeks", () => {
  it("gives the window's figures with the weekly rate of change", () => {
    expect(windowStats(win)).toEqual([
      { label: "Days fully logged", value: "22 of 30" },
      { label: "On target, on average", value: "77% of fully logged days" },
      { label: "Deficit per logged day", value: "410 kcal" },
      { label: "Training days", value: "16" },
      { label: "Weight", value: "down 1.8 kg, 0.42 kg a week" },
    ]);
    expect(windowStats({ ...win, weightDeltaPerWeek: null })![4].value).toBe("down 1.8 kg");
  });

  it("says when nothing in the window was fully logged", () => {
    expect(windowStats({ ...win, daysClosed: 0 })).toBeNull();
    expect(windowEmpty({ ...win, windowDays: 90 })).toBe("No day in the last 90 was fully logged.");
  });
});

describe("the streak and milestones", () => {
  it("gives the streak with the best, and when each milestone was reached", () => {
    expect(streakText({ stats: { streak: 4, longestStreak: 12, totalMealsLogged: 300, daysClosed: 90, kgLost: 3 }, milestones: [] })).toBe("4 (best 12)");
    expect(milestoneWhen({ id: "a", label: "First week", achieved: true, achievedOn: "2026-11-03" })).toBe("Reached 3 Nov");
    expect(milestoneWhen({ id: "b", label: "100 meals", achieved: true, achievedOn: null })).toBe("Reached before soma kept dates");
    expect(milestoneWhen({ id: "c", label: "5 kg", achieved: false, achievedOn: null })).toBe("Not reached yet");
  });
});

const year: YearReview = {
  year: 2026, totalDaysTracked: 345, daysClosed: 210, overallAdherencePct: 71, weightDeltaKg: -6.2, avgKcal: 2230, avgProteinG: 158,
  bestStreak: 41, trainingDaysTotal: 190,
  months: [
    { month: 1, daysTracked: 31, daysClosed: 20, adherencePct: 70, avgKcal: 2300, trainingDays: 15 },
    { month: 2, daysTracked: 28, daysClosed: 0, adherencePct: 0, avgKcal: 0, trainingDays: 10 },
    { month: 12, daysTracked: 0, daysClosed: 0, adherencePct: 0, avgKcal: 0, trainingDays: 0 },
  ],
};

describe("the year", () => {
  it("gives the year's figures, and the weight only when it is known", () => {
    expect(yearStats(year)).toEqual([
      { label: "Days fully logged", value: "210 of 345" },
      { label: "On target", value: "71% of fully logged days" },
      { label: "Eaten on average", value: "2230 kcal, 158 g protein" },
      { label: "Longest run of fully logged days", value: "41" },
      { label: "Training days", value: "190" },
      { label: "Weight", value: "down 6.2 kg" },
    ]);
    expect(yearStats({ ...year, weightDeltaKg: null })).toHaveLength(5);
    expect(yearStats({ ...year, daysClosed: 0 })).toBeNull();
    expect(yearEmpty(year)).toBe("No day in 2026 was fully logged.");
  });

  it("fills each month's bar by the share fully logged, and says each month in words", () => {
    const [jan, feb, dec] = year.months;
    expect(monthShare(jan)).toBeCloseTo(20 / 31);
    expect(monthShare(dec)).toBe(0);
    expect(monthInitial(jan)).toBe("J");
    expect(monthText(jan)).toBe("Jan, 20 of 31 days logged, 70% on target, 2300 kcal on average");
    expect(monthText(feb)).toBe("Feb, 0 of 28 days logged");
    expect(monthText(dec)).toBe("Dec, not reached yet");
  });
});
