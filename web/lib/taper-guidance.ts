/**
 * Race-taper guidance (soma#1290), from macro-engine-core's taper functions.
 *
 * ⛔ GUIDANCE ONLY, by design. The phase and its carb and protein numbers are shown,
 * and the day's targets do not change. Nothing here writes a target.
 *
 * The race date is the current training plan's (getPlanLifecycle), unless that plan was dropped. A
 * plan that is paused (not followed lately) still has its race, so it still gets a taper. The package
 * says the phase from the days to the race: two weeks out the volume comes down (6 g of carbs per kg),
 * the final week 7 g, the last 3 days 10 g, race day 9 g and the week after 7 g, never below the day's
 * own carb target, with protein at 1.8 g per kg or the day's own if higher. Any other day is "normal"
 * and there is nothing to show.
 */
import { classifyTaperPhase, taperCarbGPerKg, taperProteinGPerKg, type TaperPhase } from "macro-engine-core";
import type { QueryFn } from "./db";
import { getPlanLifecycle } from "./live-plan";
import { latestWeighIn } from "./weigh-ins";

export interface TaperGuidance {
  raceDate: string;
  /** Negative after the race. */
  daysToRace: number;
  phase: Exclude<TaperPhase, "normal">;
  carbGPerKg: number;
  proteinGPerKg: number;
  /** Grams at the day's weight, null without a weigh-in. */
  carbG: number | null;
  proteinG: number | null;
  weightKg: number | null;
}

function utc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** Pure: the guidance for a day, or null when the day is not in a taper or its recovery week. */
export function taperGuidance(input: {
  raceDate: string | null;
  today: string;
  weightKg: number | null;
  targetCarbsG: number | null;
  targetProteinG: number | null;
}): TaperGuidance | null {
  if (!input.raceDate) return null;
  const phase = classifyTaperPhase(utc(input.raceDate), utc(input.today));
  if (phase === "normal") return null;
  const w = input.weightKg !== null && input.weightKg > 0 ? input.weightKg : null;
  const perKg = (g: number | null) => (w !== null && g !== null && g > 0 ? g / w : 0);
  const carbGPerKg = taperCarbGPerKg(phase, { baselineGPerKg: perKg(input.targetCarbsG) });
  const proteinGPerKg = taperProteinGPerKg(phase, { baselineGPerKg: perKg(input.targetProteinG) });
  return {
    raceDate: input.raceDate,
    daysToRace: Math.round((utc(input.raceDate).getTime() - utc(input.today).getTime()) / 86400000),
    phase,
    carbGPerKg: Math.round(carbGPerKg * 10) / 10,
    proteinGPerKg: Math.round(proteinGPerKg * 10) / 10,
    carbG: w === null ? null : Math.round(carbGPerKg * w),
    proteinG: w === null ? null : Math.round(proteinGPerKg * w),
    weightKg: w,
  };
}

export async function readTaperGuidance(sql: QueryFn, today: string): Promise<TaperGuidance | null> {
  const { current } = await getPlanLifecycle(sql, today);
  const raceDate = current && current.state !== "dropped" ? current.raceDate : null;
  if (!raceDate) return null;
  const [weighIn, dayRows] = await Promise.all([
    latestWeighIn(sql, today, "taper"),
    sql`SELECT target_carbs, target_protein FROM nutrition_day WHERE date = ${today}::date`,
  ]);
  const day = (dayRows as Record<string, unknown>[])[0];
  const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  return taperGuidance({
    raceDate,
    today,
    weightKg: weighIn ? weighIn.weightKg : null,
    targetCarbsG: num(day?.target_carbs),
    targetProteinG: num(day?.target_protein),
  });
}
