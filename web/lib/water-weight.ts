/**
 * Water in the scale weight (#1291): the water creatine holds in the muscles, and the water stored
 * with carbohydrate. Both come from macro-engine-core (`creatineWaterAdjustment`,
 * `glycogenWaterOverlay`) and are shown beside the weight. Neither changes a target or the body
 * composition.
 *
 * The creatine dose and start date are the profile's (`creatine_dose_g`, `creatine_start_date`).
 * Without a start date the muscles are taken as full, which is where they are after about a month at
 * any dose.
 *
 * The carbohydrate water needs yesterday's carbohydrate and the usual amount, so it is shown only
 * when yesterday was fully logged and at least `MIN_USUAL_DAYS` of the two weeks before it were. A
 * day that was not fully logged has an unknown amount, never zero.
 */
import { creatineWaterAdjustment, glycogenWaterOverlay } from "macro-engine-core";
import { dayBack } from "@/lib/calendar-days";
import { isObservedDay } from "@/lib/observed-day";

export interface CarbDay {
  date: string;
  status: string | null;
  closedBy: string | null;
  coverage: number | null;
  carbsG: number | null;
  isRefeed: boolean;
}

export interface CreatineWater {
  doseG: number;
  startDate: string | null;
  waterKg: number;
}

export interface CarbWater {
  yesterdayCarbsG: number;
  usualCarbsG: number;
  usualDays: number;
  carbDeltaG: number;
  /** Water stored with yesterday's carbohydrate beyond the usual, in kg (negative when below it). */
  glycogenKg: number;
  /** The last refeed in the two weeks before today, and the water it still adds. */
  refeedOn: string | null;
  refeedKg: number;
  /** The range the weight would be in without that water. */
  lowKg: number;
  highKg: number;
}

/** How many fully logged days of the 14 before yesterday give a usual amount. */
export const MIN_USUAL_DAYS = 5;

function observed(d: CarbDay): boolean {
  const closedBy = d.closedBy === "user" || d.closedBy === "auto" ? d.closedBy : null;
  return isObservedDay({ status: d.status, closedBy, coverage: d.coverage });
}

function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function utc(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
}

/** The creatine water on `today`, or null when no dose is set. Pure. */
export function creatineWater(ffmKg: number | null, doseG: number | null, startDate: string | null, today: string): CreatineWater | null {
  if (ffmKg === null || !(ffmKg > 0) || doseG === null || !(doseG > 0)) return null;
  const waterKg = creatineWaterAdjustment({
    ffmKg,
    doseGPerDay: doseG,
    startDate: startDate === null ? null : new Date(utc(startDate)),
    today: new Date(utc(today)),
  });
  return { doseG, startDate, waterKg: round(waterKg, 2) };
}

/**
 * The carbohydrate water in the weight on `today`: yesterday's carbohydrate against the average of
 * the fully logged days in the 14 before it other than refeeds, and any refeed in the two weeks before today. Null when
 * yesterday was not fully logged or fewer than `MIN_USUAL_DAYS` days give the usual amount. Pure.
 */
export function carbWater(days: readonly CarbDay[], today: string, weightKg: number): CarbWater | null {
  const byDate = new Map(days.map((d) => [d.date.slice(0, 10), d]));
  const y = byDate.get(dayBack(today, 1));
  if (!y || !observed(y) || y.carbsG === null) return null;
  const usual: number[] = [];
  for (let i = 2; i <= 15; i++) {
    const d = byDate.get(dayBack(today, i));
    // A refeed is not a usual day: its water is the refeed's own term below, so counting it here too
    // would raise the baseline and shrink the swing of every day after it.
    if (d && observed(d) && d.carbsG !== null && !d.isRefeed) usual.push(d.carbsG);
  }
  if (usual.length < MIN_USUAL_DAYS) return null;
  const usualCarbsG = usual.reduce((a, b) => a + b, 0) / usual.length;
  let refeedOn: string | null = null;
  for (let i = 1; i <= 14 && refeedOn === null; i++) {
    const d = byDate.get(dayBack(today, i));
    if (d && observed(d) && d.isRefeed) refeedOn = d.date.slice(0, 10);
  }
  const carbDeltaG = y.carbsG - usualCarbsG;
  const daysSinceRefeed = refeedOn === null ? Number.POSITIVE_INFINITY : (utc(today) - utc(refeedOn)) / 86_400_000;
  const o = glycogenWaterOverlay(weightKg, { daysSinceRefeed, carbDeltaG });
  return {
    yesterdayCarbsG: Math.round(y.carbsG),
    usualCarbsG: Math.round(usualCarbsG),
    usualDays: usual.length,
    carbDeltaG: Math.round(carbDeltaG),
    glycogenKg: round(o.glycogenSwingKg, 2),
    refeedOn,
    refeedKg: round(o.refeedOffsetKg, 2),
    lowKg: round(o.ciLowKg, 1),
    highKg: round(o.ciHighKg, 1),
  };
}
