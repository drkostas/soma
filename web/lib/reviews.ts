/**
 * The weekly wrap-up, the 30/60/90-day progression, the year review and the milestones (soma#1292),
 * from macro-engine-core's own functions. This file only chooses which days they are given.
 *
 * ⛔ A DAY NOBODY LOGGED IS UNKNOWN, NOT ZERO. The sync closes every past day, so 155 of the 163
 * automatically closed days on 11 Dec 2026 hold 0 kcal eaten because nothing was logged on them. A
 * review that counted those as closed would grade every such week F and average 0 kcal. So a day
 * counts as closed here only when `isObservedDay` says so (closed by the person, or every slot logged
 * or skipped), the same rule the adaptive TDEE and the day plan use. Every other day is passed as not
 * closed, so the package leaves it out of adherence and the averages, and still counts it in the
 * days of the period.
 *
 * Periods are calendar days, as in macro-engine's own app. A week is the 7 dates ending on a chosen
 * date, a window the last 30, 60 or 90 dates, a year 1 Jan to 31 Dec (or to today), so "days" is
 * always the length of the period and "closed" is what was logged in it. Protein per kg is judged
 * against the latest plausible weigh-in on or before the period's last date, and is null when there
 * is none, never a stand-in weight.
 */
import {
  ALLOWED_WINDOWS,
  MILESTONES,
  computeProgressionWindow,
  computeStreak,
  computeWeeklyWrapup,
  computeYearReview,
  isObservedDay,
  largestWeightDropKg,
  wrapupTakeaway,
  type ClosedDay,
  type ProgressionWindow,
  type Stats,
  type WeeklyWrapup,
  type YearReview,
} from "macro-engine-core";
import type { QueryFn } from "./db";
import { readNutritionDaysBetween, type NutritionDayRow } from "./adaptive-tdee";
import { calendarDays, dayBack } from "./calendar-days";
import { orEmptyIfMissing } from "./missing-relation";
import { RUN_TYPE_KEYS } from "./close-day";
import { keepPlausible, latestWeighIn, type WeighIn } from "./weigh-ins";
import { sendPush } from "./notify-push";

/** One calendar day as the review functions take it (the package's DayRecord, with tdee). */
export interface ReviewDay {
  day: string;
  targetKcal: number;
  actualKcal: number;
  proteinG: number;
  weightKg: number | null;
  hadTraining: boolean;
  wasClosed: boolean;
  tdeeKcal: number | null;
}

/** A nutrition_day row with its slot coverage, as `readNutritionDaysBetween` returns it. */
export type ReviewDayRow = Pick<
  NutritionDayRow,
  "date" | "status" | "closed_by" | "coverage" | "target_calories" | "actual_calories" | "actual_protein" | "tdee_used" | "deficit_used"
>;

function closedBy(v: string | null): "user" | "auto" | null {
  return v === "user" || v === "auto" ? v : null;
}

function observed(r: ReviewDayRow): boolean {
  return isObservedDay({ status: r.status, closedBy: closedBy(r.closed_by), coverage: r.coverage === null ? null : Number(r.coverage) });
}

/**
 * The days from `from` to `to` as the package takes them. A date with no nutrition_day row is a day
 * nothing was planned or logged on, so it is not closed. The weight is that date's last plausible
 * weigh-in, or null.
 */
export function buildReviewDays(
  rows: readonly ReviewDayRow[],
  weighIns: readonly WeighIn[],
  trainingDates: ReadonlySet<string>,
  from: string,
  to: string,
): ReviewDay[] {
  const byDate = new Map(rows.map((r) => [String(r.date).slice(0, 10), r]));
  const weightOn = new Map<string, number>();
  for (const w of weighIns) weightOn.set(w.date.slice(0, 10), w.weightKg);
  return calendarDays(from, to).map((day) => {
    const r = byDate.get(day);
    const closed = r ? observed(r) : false;
    return {
      day,
      targetKcal: Number(r?.target_calories) || 0,
      actualKcal: closed ? Number(r?.actual_calories) || 0 : 0,
      proteinG: closed ? Number(r?.actual_protein) || 0 : 0,
      weightKg: weightOn.get(day) ?? null,
      hadTraining: trainingDates.has(day),
      wasClosed: closed,
      tdeeKcal: r?.tdee_used === null || r?.tdee_used === undefined ? null : Number(r.tdee_used),
    };
  });
}

/** The days a person logged, newest first, as the streak takes them. */
export function streakDays(rows: readonly ReviewDayRow[]): ClosedDay[] {
  return rows
    .filter((r) => observed(r) && r.tdee_used !== null && r.actual_calories !== null && r.deficit_used !== null)
    .map((r) => ({
      date: String(r.date).slice(0, 10),
      tdee_used: Number(r.tdee_used),
      actual_calories: Number(r.actual_calories),
      deficit_used: Number(r.deficit_used),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** The milestone numbers, counted only over what was logged and weighed. */
export function milestoneStats(rows: readonly ReviewDayRow[], mealsLogged: number, weighIns: readonly WeighIn[]): Stats & { longestStreak: number } {
  const { streak, longest } = computeStreak(streakDays(rows));
  return {
    streak,
    longestStreak: longest,
    totalMealsLogged: mealsLogged,
    daysClosed: rows.filter(observed).length,
    kgLost: largestWeightDropKg(weighIns.map((w) => ({ date: w.date, kg: w.weightKg }))),
  };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** Plausible weigh-ins from `from` to `to`, judged against 90 days of neighbours on each side. */
export async function readWeighIns(sql: QueryFn, from: string, to: string, where: string): Promise<WeighIn[]> {
  const rows = (await sql`
    SELECT date::text AS date, weight_grams / 1000.0 AS weight_kg, body_fat_pct
    FROM weight_log
    WHERE coalesce(upper(source_type), '') <> 'USER_SETTING' AND weight_grams IS NOT NULL AND weight_grams > 0
      AND date BETWEEN ${from}::date - interval '90 days' AND ${to}::date + interval '90 days'
    ORDER BY date
  `) as unknown as { date: string; weight_kg: number; body_fat_pct: number | null }[];
  const kept = keepPlausible(
    rows.map((r) => ({ date: r.date, weightKg: Number(r.weight_kg), bodyFatPct: r.body_fat_pct === null ? null : Number(r.body_fat_pct) })),
    where,
  );
  return kept.filter((w) => w.date >= from && w.date <= to);
}

/** Dates with a run on the watch or a gym workout from Hevy. */
export async function readTrainingDates(sql: QueryFn, from: string, to: string): Promise<Set<string>> {
  const rows = (await sql`
    SELECT DISTINCT (raw_json->>'startTimeLocal')::date::text AS date
    FROM garmin_activity_raw
    WHERE endpoint_name = 'summary'
      AND raw_json->'activityType'->>'typeKey' = ANY(${[...RUN_TYPE_KEYS]})
      AND (raw_json->>'startTimeLocal')::date BETWEEN ${from}::date AND ${to}::date
    UNION
    SELECT DISTINCT workout_date::text FROM workout_enrichment
    WHERE workout_date BETWEEN ${from}::date AND ${to}::date
      AND EXISTS (SELECT 1 FROM hevy_raw_data h WHERE h.hevy_id = workout_enrichment.hevy_id AND h.endpoint_name = 'workout')
  `) as unknown as { date: string }[];
  return new Set(rows.map((r) => r.date));
}

async function readDays(sql: QueryFn, from: string, to: string): Promise<ReviewDay[]> {
  const [rows, weighIns, training] = await Promise.all([
    readNutritionDaysBetween(sql, from, to),
    readWeighIns(sql, from, to, "reviews"),
    readTrainingDates(sql, from, to),
  ]);
  return buildReviewDays(rows, weighIns, training, from, to);
}

export interface WeekReview extends Omit<WeeklyWrapup, "avgProteinGPerKg"> {
  /** Protein per kg of the latest weigh-in on or before the week's last date, or null with none. */
  avgProteinGPerKg: number | null;
  takeaway: string;
}

/** The 7 dates ending on `end`. */
export async function weekReview(sql: QueryFn, end: string): Promise<WeekReview> {
  const [days, weight] = await Promise.all([readDays(sql, dayBack(end, 6), end), latestWeighIn(sql, end, "wrapup")]);
  const w = computeWeeklyWrapup(days, { weightKg: weight?.weightKg ?? 0 });
  return { ...w, avgProteinGPerKg: weight ? w.avgProteinGPerKg : null, takeaway: wrapupTakeaway(w) };
}

/** The last `windowDays` dates ending on `end`. */
export async function progressionReview(sql: QueryFn, windowDays: number, end: string): Promise<ProgressionWindow> {
  if (!ALLOWED_WINDOWS.includes(windowDays)) throw new RangeError(`window must be one of ${ALLOWED_WINDOWS.join(", ")}`);
  const [days, weight] = await Promise.all([readDays(sql, dayBack(end, windowDays - 1), end), latestWeighIn(sql, end, "progression")]);
  return computeProgressionWindow(days, { weightKg: weight?.weightKg ?? 0, windowDays });
}

/** 1 Jan to 31 Dec of `year`, cut at `today` for the current year. */
export async function yearReview(sql: QueryFn, year: number, today: string): Promise<YearReview> {
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  const days = from > today ? [] : await readDays(sql, from, end < today ? end : today);
  return computeYearReview(days, { year });
}

// ── Milestones ───────────────────────────────────────────────────────────────────────────────────

export interface MilestoneState {
  id: string;
  label: string;
  achieved: boolean;
  /** The date soma first saw it reached, or null when it was already reached before soma recorded milestones. */
  achievedOn: string | null;
}

async function readAllStats(sql: QueryFn, today: string): Promise<Stats & { longestStreak: number }> {
  const [rows, meals, weighIns] = await Promise.all([
    readNutritionDaysBetween(sql, "1970-01-01", today),
    sql`SELECT COUNT(*)::int AS c FROM meal_log WHERE calories > 0`,
    readWeighIns(sql, "1970-01-01", today, "milestones"),
  ]);
  return milestoneStats(rows, Number(meals[0]?.c) || 0, weighIns);
}

/** Every milestone, whether it is reached, and when soma first saw it, without writing anything. */
export async function readMilestones(sql: QueryFn, today: string): Promise<{ stats: Stats & { longestStreak: number }; milestones: MilestoneState[] }> {
  const [stats, recorded] = await Promise.all([
    readAllStats(sql, today),
    orEmptyIfMissing("nutrition/milestones", sql`SELECT milestone_id, achieved_on::text AS achieved_on FROM nutrition_milestone`, []),
  ]);
  const on = new Map(recorded.map((r) => [String(r.milestone_id), r.achieved_on === null ? null : String(r.achieved_on)]));
  return {
    stats,
    milestones: MILESTONES.map((m) => ({ id: m.id, label: m.label, achieved: m.test(stats), achievedOn: on.get(m.id) ?? null })),
  };
}

/**
 * Record the milestones reached since the last run and send each one the milestone push (the
 * person's on_milestone setting decides whether it goes). The first run finds an empty table and
 * records what was already reached with no date and no push, because those were not reached now.
 * A milestone once reached stays recorded, so a streak that ends does not push again when it
 * returns. Returns the ids recorded on this run.
 */
export async function recordMilestones(sql: QueryFn, today: string): Promise<{ recorded: string[]; pushed: number; firstRun: boolean }> {
  const stats = await readAllStats(sql, today);
  const existing = await sql`SELECT milestone_id FROM nutrition_milestone`;
  const firstRun = existing.length === 0;
  const have = new Set(existing.map((r) => String(r.milestone_id)));
  const recorded: string[] = [];
  let pushed = 0;
  for (const m of MILESTONES) {
    if (have.has(m.id) || !m.test(stats)) continue;
    const ins = await sql`
      INSERT INTO nutrition_milestone (milestone_id, achieved_on)
      VALUES (${m.id}, ${firstRun ? null : today}::date)
      ON CONFLICT (milestone_id) DO NOTHING
      RETURNING milestone_id`;
    if (!ins.length) continue;
    recorded.push(m.id);
    if (!firstRun) pushed += await sendPush(sql, { title: "Milestone reached", body: m.label, url: "/nutrition", eventType: "milestone" });
  }
  return { recorded, pushed, firstRun };
}
