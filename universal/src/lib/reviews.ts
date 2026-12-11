/**
 * The "How it went" card's words (#1344), the app's side of web/components/reviews-card.tsx: the
 * weekly wrap-up, the 30, 60 or 90 days, the deficit streak with the milestones, and the year
 * review, from /api/nutrition/{wrapup,progression,milestones,year-review}. Every figure counts only
 * the days a person logged, so a period with nothing logged says so rather than showing zeros. The
 * grades and sums come from macro-engine-core on the server; this file only writes them as words.
 */
import { dayMonth, monthName } from "./card-words";

export interface WeekReview {
  weekStart: string;
  weekEnd: string;
  daysTotal: number;
  daysClosed: number;
  adherencePct: number;
  avgKcal: number;
  avgProteinG: number;
  avgProteinGPerKg: number | null;
  trainingDays: number;
  weightDeltaKg: number | null;
  grade: string;
  takeaway: string;
}

export interface WindowReview {
  windowDays: number;
  daysTotal: number;
  daysClosed: number;
  weightDeltaKg: number | null;
  weightDeltaPerWeek: number | null;
  adherenceAvgPct: number;
  avgDailyDeficit: number;
  trainingDays: number;
}

export interface Milestones {
  stats: { streak: number; longestStreak: number; totalMealsLogged: number; daysClosed: number; kgLost: number };
  milestones: { id: string; label: string; achieved: boolean; achievedOn: string | null }[];
}

export interface MonthReview {
  month: number;
  daysTracked: number;
  daysClosed: number;
  adherencePct: number;
  avgKcal: number;
  trainingDays: number;
}

export interface YearReview {
  year: number;
  totalDaysTracked: number;
  daysClosed: number;
  overallAdherencePct: number;
  weightDeltaKg: number | null;
  avgKcal: number;
  avgProteinG: number;
  bestStreak: number;
  trainingDaysTotal: number;
  months: MonthReview[];
}

export type Stat = { label: string; value: string };

export const WINDOWS = [30, 60, 90] as const;
export type WindowDays = (typeof WINDOWS)[number];

export const FULLY_LOGGED_NOTE = "A day is fully logged when you closed it, or when every meal in it was logged or skipped.";

const FEW_WEIGH_INS = "fewer than 2 weigh-ins";

/** "down 1.2 kg", "up 0.4 kg" or "no change". */
export function kg(v: number): string {
  if (v === 0) return "no change";
  return `${v < 0 ? "down" : "up"} ${Math.abs(v).toFixed(1)} kg`;
}

export function weekTitle(w: WeekReview): string {
  return `Last 7 days, ${dayMonth(w.weekStart)} to ${dayMonth(w.weekEnd)}`;
}

/** The week's figures, or null when no day was fully logged (then WEEK_EMPTY says so). */
export function weekStats(w: WeekReview): Stat[] | null {
  if (w.daysClosed === 0) return null;
  return [
    { label: "Days fully logged", value: `${w.daysClosed} of ${w.daysTotal}` },
    { label: "On target (within 10%)", value: `${w.adherencePct}% of fully logged days` },
    { label: "Eaten on average", value: `${w.avgKcal} kcal` },
    { label: "Protein on average", value: `${w.avgProteinG} g${w.avgProteinGPerKg === null ? "" : ` (${w.avgProteinGPerKg.toFixed(1)} g/kg)`}` },
    { label: "Training days", value: String(w.trainingDays) },
    { label: "Weight", value: w.weightDeltaKg === null ? FEW_WEIGH_INS : kg(w.weightDeltaKg) },
  ];
}

export const WEEK_EMPTY = "No day in these 7 was fully logged, so there is no grade.";

/** The window's figures, or null when no day in it was fully logged. */
export function windowStats(w: WindowReview): Stat[] | null {
  if (w.daysClosed === 0) return null;
  const weight =
    w.weightDeltaKg === null
      ? FEW_WEIGH_INS
      : `${kg(w.weightDeltaKg)}${w.weightDeltaPerWeek === null ? "" : `, ${Math.abs(w.weightDeltaPerWeek).toFixed(2)} kg a week`}`;
  return [
    { label: "Days fully logged", value: `${w.daysClosed} of ${w.daysTotal}` },
    { label: "On target, on average", value: `${w.adherenceAvgPct}% of fully logged days` },
    { label: "Deficit per logged day", value: `${w.avgDailyDeficit} kcal` },
    { label: "Training days", value: String(w.trainingDays) },
    { label: "Weight", value: weight },
  ];
}

export function windowEmpty(w: WindowReview): string {
  return `No day in the last ${w.windowDays} was fully logged.`;
}

/** "4 (best 12)". */
export function streakText(m: Milestones): string {
  return `${m.stats.streak} (best ${m.stats.longestStreak})`;
}

/** When a milestone was reached, or that it is not yet. The web shows this on hover. */
export function milestoneWhen(x: Milestones["milestones"][number]): string {
  if (!x.achieved) return "Not reached yet";
  return x.achievedOn ? `Reached ${dayMonth(x.achievedOn)}` : "Reached before soma kept dates";
}

export function yearTitle(y: YearReview): string {
  return `${y.year} so far`;
}

/** The year's figures, or null when no day in it was fully logged. */
export function yearStats(y: YearReview): Stat[] | null {
  if (y.daysClosed === 0) return null;
  const rows: Stat[] = [
    { label: "Days fully logged", value: `${y.daysClosed} of ${y.totalDaysTracked}` },
    { label: "On target", value: `${y.overallAdherencePct}% of fully logged days` },
    { label: "Eaten on average", value: `${y.avgKcal} kcal, ${y.avgProteinG} g protein` },
    { label: "Longest run of fully logged days", value: String(y.bestStreak) },
    { label: "Training days", value: String(y.trainingDaysTotal) },
  ];
  if (y.weightDeltaKg !== null) rows.push({ label: "Weight", value: kg(y.weightDeltaKg) });
  return rows;
}

export function yearEmpty(y: YearReview): string {
  return `No day in ${y.year} was fully logged.`;
}

export const MONTHS_LEAD = "Days fully logged each month";

/** How much of a month's bar is filled, 0 to 1. */
export function monthShare(mo: MonthReview): number {
  return mo.daysTracked ? mo.daysClosed / mo.daysTracked : 0;
}

/** The month's initial under its bar. */
export function monthInitial(mo: MonthReview): string {
  return monthName(mo.month).slice(0, 1);
}

/** A month's figures in words (the web shows this on hover; the app reads it out). */
export function monthText(mo: MonthReview): string {
  const name = monthName(mo.month);
  if (mo.daysTracked === 0) return `${name}, not reached yet`;
  return `${name}, ${mo.daysClosed} of ${mo.daysTracked} days logged${mo.daysClosed ? `, ${mo.adherencePct}% on target, ${mo.avgKcal} kcal on average` : ""}`;
}
