/**
 * The safety rails macro-engine-core defines beyond the energy floor (#1289): how fast weight comes
 * off against the tier's cap, how many recent days fell short of the protein floor, and how many
 * deficit days the current cut has run.
 *
 * Each reads only what was really recorded. A day counts only when it is closed and its logging
 * covers the floor (macro-engine-core's `contributes`), so a day with nothing logged is no data
 * rather than a day of zero intake, and a rail with no data says unknown, never green.
 */
import {
  checkProteinFloor,
  checkRateCap,
  classifyCounter,
  computeCounter,
  contributesToAdaptiveTdee,
  daysBetween,
  getThresholds,
  STREAK_MAX_GAP_DAYS,
  type AdaptiveDayRow,
  type CounterStatus,
  type DurationThresholds,
  type Mode,
  type RateStatus,
  type Tier,
  type WeighIn,
} from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { keepPlausible } from "@/lib/weigh-ins";
import { DEFICIT_MODES } from "@/lib/diet-mode";
import { readNutritionDayRows } from "@/lib/adaptive-tdee";

/** Days of weigh-ins the rate check reads (its longest window is 14). */
export const RATE_WEIGH_IN_DAYS = 21;
/** Days the protein check looks back over. */
export const PROTEIN_DAYS = 7;
/** Days the deficit-day counter looks back over, past the longest threshold (112 + 28). */
export const COUNTER_DAYS = 140;

export interface RailDay extends AdaptiveDayRow {
  actual_protein: number | null;
}

export interface Rails {
  rate: {
    /** "not_cutting" outside a deficit mode, "unknown" without a tier or weigh-ins. */
    status: RateStatus | "not_cutting";
    rate7DayPct: number | null;
    rate14DayPct: number | null;
    softCap: number | null;
    hardCap: number | null;
    /** Whether the day the cut began is known; when it is not, the first-two-weeks allowance is not applied. */
    cutStartKnown: boolean;
  };
  protein: { status: "green" | "amber" | "unknown"; floorG: number | null; daysBelowFloor: number | null; daysCounted: number };
  counter: { status: CounterStatus | "unknown"; days: number | null; thresholds: DurationThresholds | null; daysCounted: number };
}

export interface RailsInput {
  /** Plausible weigh-ins, oldest first. */
  weighIns: readonly WeighIn[];
  /** Nutrition days, oldest first. */
  days: readonly RailDay[];
  weightKg: number | null;
  tier: Tier | null;
  mode: Mode;
  deficitPhaseStart: string | null;
  today: string;
}

const burnOf = (d: AdaptiveDayRow): number =>
  Number(d.tdee_used) || (Number(d.target_calories) || 0) + (Number(d.deficit_used) || 0);

/** The rails on `today`. Pure. */
export function rails(input: RailsInput): Rails {
  const { weighIns, days, weightKg, tier, mode, deficitPhaseStart, today } = input;

  let rate: Rails["rate"];
  const cutStartKnown = deficitPhaseStart !== null;
  if (!DEFICIT_MODES.includes(mode)) {
    rate = { status: "not_cutting", rate7DayPct: null, rate14DayPct: null, softCap: null, hardCap: null, cutStartKnown };
  } else if (tier === null || weighIns.length === 0) {
    rate = { status: "unknown", rate7DayPct: null, rate14DayPct: null, softCap: null, hardCap: null, cutStartKnown };
  } else {
    const current = weighIns[weighIns.length - 1].weightKg;
    const sinceStart = deficitPhaseStart === null ? Number.MAX_SAFE_INTEGER : daysBetween(deficitPhaseStart, today);
    const r = checkRateCap(weighIns, tier, mode === "aggressive" ? "aggressive" : "standard", current, sinceStart);
    rate = { ...r, cutStartKnown };
  }

  const counted = days.filter((d) => contributesToAdaptiveTdee(d) && (Number(d.actual_calories) || 0) > 0);

  const recent = counted.filter((d) => {
    const back = daysBetween(d.date, today);
    return back >= 1 && back <= PROTEIN_DAYS;
  });
  const protein: Rails["protein"] =
    recent.length === 0 || weightKg === null
      ? { status: "unknown", floorG: null, daysBelowFloor: null, daysCounted: recent.length }
      : { ...checkProteinFloor(recent.map((d) => Number(d.actual_protein) || 0), weightKg), daysCounted: recent.length };

  // The counter describes the current cut, so it reads only the unbroken run of logged days that
  // leads up to today: a gap of more than STREAK_MAX_GAP_DAYS without data ends it, the same gap rule
  // as macro-engine-core's countDeficitDuration. Days logged months ago are a different cut.
  const run: RailDay[] = [];
  let anchor = today;
  for (let i = counted.length - 1; i >= 0; i--) {
    if (daysBetween(counted[i].date, anchor) > STREAK_MAX_GAP_DAYS) break;
    run.unshift(counted[i]);
    anchor = counted[i].date;
  }
  const entries = run.filter((d) => burnOf(d) > 0).map((d) => ({ intakeKcal: Number(d.actual_calories), tdeeKcal: burnOf(d) }));
  let counter: Rails["counter"];
  if (entries.length === 0) {
    counter = { status: "unknown", days: null, thresholds: null, daysCounted: 0 };
  } else {
    const deficits = entries.filter((e) => e.intakeKcal < e.tdeeKcal * 0.95).map((e) => ((e.tdeeKcal - e.intakeKcal) / e.tdeeKcal) * 100);
    const avg = deficits.length ? deficits.reduce((a, b) => a + b, 0) / deficits.length : 0;
    const thresholds = getThresholds(avg);
    const n = computeCounter(entries);
    counter = { status: classifyCounter(n, thresholds), days: n, thresholds, daysCounted: entries.length };
  }

  return { rate, protein, counter };
}

/** The rails on `today`, read from the database. */
export async function readRails(
  sql: QueryFn,
  today: string,
  ctx: { weightKg: number | null; tier: Tier | null; mode: Mode; deficitPhaseStart: string | null },
): Promise<Rails> {
  const [weightRows, dayRows] = await Promise.all([
    sql`
      SELECT date::text AS date, weight_grams / 1000.0 AS weight_kg
      FROM weight_log
      WHERE coalesce(upper(source_type), '') <> 'USER_SETTING' AND weight_grams IS NOT NULL AND weight_grams > 0
        AND date <= ${today}::date AND date > ${today}::date - ${RATE_WEIGH_IN_DAYS}::int
      ORDER BY date
    `,
    readNutritionDayRows(sql, today, COUNTER_DAYS),
  ]);
  const weighIns = keepPlausible(
    weightRows.map((w) => ({ date: String(w.date), weightKg: Number(w.weight_kg) })),
    "safety-rails",
  );
  return rails({ ...ctx, weighIns, days: dayRows.filter((d) => d.date < today), today });
}
