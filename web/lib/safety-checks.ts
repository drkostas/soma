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
  applyRefeedToCounter,
  checkProteinFloor,
  PLATEAU_MIN_DAYS,
  PLATEAU_MIN_WEIGH_INS,
  spanDays,
  computeRefeedPressureScore,
  computeRefeedTargets,
  detectPlateau,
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
import { computeAdaptiveContext, readNutritionDayRows } from "@/lib/adaptive-tdee";

/** Days of weigh-ins read: the plateau check needs 21 of history, the rate check 14. */
export const WEIGH_IN_DAYS = 42;
/** Days of weigh-ins the rate check reads (its longest window is 14). */
export const RATE_WEIGH_IN_DAYS = 21;
/** The refeed pressure from which a refeed is suggested (macro-engine's own app shows it from 60). */
export const REFEED_PRESSURE_SUGGEST = 60;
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
  /** "unknown" without enough weigh-ins or without a TDEE estimate from logged days. */
  plateau: { status: "plateau" | "moving" | "recomp" | "unknown"; type: string | null; daysStalled: number; slopeKgPerWk: number | null };
  /** 0 to 100, or null without a logged cut to measure. */
  refeed: {
    pressure: number | null;
    suggested: boolean;
    /** A refeed day's targets at maintenance (computeRefeedTargets), when one is suggested and the TDEE is known. */
    targets: { kcal: number; proteinG: number; carbsG: number; fatG: number } | null;
  };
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
  /** Plausible weigh-ins of the last WEIGH_IN_DAYS, oldest first, for the plateau. Defaults to `weighIns`. */
  plateauWeighIns?: readonly WeighIn[];
  /** Whether the adaptive TDEE is known and steady, or null when it cannot be estimated. */
  tdeeStable?: boolean | null;
  /** HRV's 7-day average against its baseline, in percent, or null. */
  hrvTrendPct?: number | null;
  /** The mean training readiness (0 to 100) of the last 7 days, or null. */
  readinessAvg?: number | null;
  /** The adaptive TDEE from logged days, or null. */
  tdee?: number | null;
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
    // A refeed earns the counter back days (macro-engine-core's applyRefeedToCounter): 3 for a
    // one-day refeed, 6 for two days in a row.
    let n = computeCounter(entries);
    for (let i = 0; i < run.length; i++) {
      if (!run[i].is_refeed) continue;
      const two = i + 1 < run.length && run[i + 1].is_refeed && daysBetween(run[i].date, run[i + 1].date) === 1;
      n = applyRefeedToCounter(n, { refeedLengthDays: two ? 2 : 1 });
      if (two) i++;
    }
    counter = { status: classifyCounter(n, thresholds), days: n, thresholds, daysCounted: entries.length };
  }

  const pw = input.plateauWeighIns ?? weighIns;
  let plateau: Rails["plateau"] = { status: "unknown", type: null, daysStalled: 0, slopeKgPerWk: null };
  // Judged only with the history detectPlateau needs, and with a steady TDEE estimate from logged
  // days: without that estimate a stall cannot be told from eating more.
  const enough = pw.length >= PLATEAU_MIN_WEIGH_INS && spanDays(pw) >= PLATEAU_MIN_DAYS;
  if (enough && input.tdeeStable === true) {
    const p = detectPlateau(pw, { tdeeStable: true });
    plateau = {
      status: p.type === "recomp" ? "recomp" : p.isPlateau ? "plateau" : "moving",
      type: p.type,
      daysStalled: p.daysStalled,
      slopeKgPerWk: p.emaSlopeKgPerWk,
    };
  }

  let refeed: Rails["refeed"] = { pressure: null, suggested: false, targets: null };
  if (counter.days !== null && tier !== null) {
    const lossPct = rate.rate14DayPct ?? rate.rate7DayPct;
    const pressure = Math.round(computeRefeedPressureScore({
      deficitDays: counter.days,
      weightStallDays: plateau.daysStalled,
      // A missing HRV or readiness reading adds no pressure, rather than a guessed amount.
      hrv7dTrendPct: input.hrvTrendPct ?? 0,
      readinessAvg: input.readinessAvg ?? 100,
      bfTier: tier,
      weightLossVelocityPctPerWk: lossPct !== null && lossPct < 0 ? -lossPct : 0,
    }));
    const suggested = pressure >= REFEED_PRESSURE_SUGGEST;
    const targets = suggested && input.tdee && weightKg ? computeRefeedTargets({ weightKg, tdee: input.tdee }) : null;
    refeed = { pressure, suggested, targets };
  }

  return { rate, protein, counter, plateau, refeed };
}

/** The rails on `today`, read from the database. */
export async function readRails(
  sql: QueryFn,
  today: string,
  ctx: { weightKg: number | null; tier: Tier | null; mode: Mode; deficitPhaseStart: string | null },
): Promise<Rails> {
  const [weightRows, dayRows, adaptive, health] = await Promise.all([
    sql`
      SELECT date::text AS date, weight_grams / 1000.0 AS weight_kg
      FROM weight_log
      WHERE coalesce(upper(source_type), '') <> 'USER_SETTING' AND weight_grams IS NOT NULL AND weight_grams > 0
        AND date <= ${today}::date AND date > ${today}::date - ${WEIGH_IN_DAYS}::int
      ORDER BY date
    `,
    readNutritionDayRows(sql, today, COUNTER_DAYS),
    computeAdaptiveContext(sql, today).catch(() => null),
    sql`
      SELECT
        (SELECT (hrv_weekly_avg / NULLIF(hrv_baseline, 0) - 1) * 100 FROM daily_health_summary
          WHERE date <= ${today}::date AND hrv_weekly_avg > 0 AND hrv_baseline > 0 ORDER BY date DESC LIMIT 1) AS hrv_trend_pct,
        (SELECT AVG(training_readiness_score) FROM daily_health_summary
          WHERE date <= ${today}::date AND date > ${today}::date - 7 AND training_readiness_score > 0) AS readiness_avg
    `,
  ]);
  const all = keepPlausible(
    weightRows.map((w) => ({ date: String(w.date), weightKg: Number(w.weight_kg) })),
    "safety-rails",
  );
  const weighIns = all.filter((w) => daysBetween(w.date, today) < RATE_WEIGH_IN_DAYS);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return rails({
    ...ctx,
    weighIns,
    plateauWeighIns: all,
    days: dayRows.filter((d) => d.date < today),
    today,
    tdeeStable: adaptive ? !adaptive.driftFlag : null,
    tdee: adaptive?.effectiveTdee ?? null,
    hrvTrendPct: num(health[0]?.hrv_trend_pct),
    readinessAvg: num(health[0]?.readiness_avg),
  });
}
