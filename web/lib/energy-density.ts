/**
 * How many calories one kilogram of this person's weight change holds (#1343).
 *
 * macro-engine-core's `energyDensity` decides it. It is the usual 7,700 until there are 28 finished
 * days in a row with all food logged, and then the number measured on those days. This file reads the
 * days for it, so every route that turns calories into kilograms counts with the same number.
 */
import { KCAL_PER_KG, OWN_DENSITY_MIN_DAYS, energyDensity, isObservedDay, type DayIn, type EnergyDensity } from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { orEmptyIfMissing } from "@/lib/missing-relation";

const DAY_MS = 86_400_000;
/** A number measured more than a year ago says little about the body now. */
const LOOK_BACK_DAYS = 365;

/** The number for `today`, from the days before it. `weighIns` are the plausible ones. */
export async function readEnergyDensity(sql: QueryFn, weighIns: { date: string; weightKg: number }[], today: string): Promise<EnergyDensity> {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - LOOK_BACK_DAYS * DAY_MS).toISOString().slice(0, 10);
  const rows = await orEmptyIfMissing(
    "energy-density",
    sql`
      SELECT n.date::text AS date, n.status, n.closed_by, n.actual_calories, n.target_calories, n.deficit_used,
             h.total_kilocalories AS garmin_burn,
             (
               SELECT COUNT(DISTINCT s)::float / 4
               FROM (
                 SELECT m.meal_slot AS s FROM meal_log m WHERE m.date = n.date AND m.calories > 0
                 UNION
                 SELECT unnest(COALESCE(n.skipped_slots, ARRAY[]::text[]))
               ) u
               WHERE u.s IN ('breakfast', 'lunch', 'dinner', 'pre_sleep')
             ) AS coverage,
             COALESCE((SELECT SUM(m.calories) FROM meal_log m WHERE m.date = n.date), 0)
               + COALESCE((SELECT SUM(d.calories) FROM drink_log d WHERE d.date = n.date), 0) AS logged_calories
      FROM nutrition_day n
      LEFT JOIN daily_health_summary h ON h.date = n.date
      WHERE n.date >= ${since}::date AND n.date < ${today}::date
      ORDER BY n.date
    `,
    [] as Record<string, unknown>[],
  );
  return energyDensity(weighIns.map((w) => ({ date: w.date.slice(0, 10), weightKg: w.weightKg })), rows.map(dayOf));
}

function dayOf(r: Record<string, unknown>): DayIn {
  const observed = isObservedDay({
    status: (r.status as string | null) ?? null,
    closedBy: (r.closed_by as "user" | "auto" | null) ?? null,
    coverage: r.coverage == null ? null : Number(r.coverage),
  });
  const garmin = Number(r.garmin_burn) || 0;
  const target = Number(r.target_calories) || 0;
  // The day's burn as the trajectory reads it: the watch's total, or else the plan's. Without a plan
  // and without a whole day on the watch there is none, and the day does not count.
  const burn = garmin > 1500 ? garmin : target > 0 && r.deficit_used != null ? target + Number(r.deficit_used) : 0;
  return {
    date: String(r.date).slice(0, 10),
    observed,
    loggedKcal: Number(r.status === "closed" ? r.actual_calories : r.logged_calories) || 0,
    loggedShare: observed ? 1 : 0,
    burn,
  };
}

const dayText = (iso: string, year: boolean) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
/** "1 Mar to 30 Mar 2026", with the year on both days when it changes in between. */
const rangeText = (from: string, to: string) => `${dayText(from, from.slice(0, 4) !== to.slice(0, 4))} to ${dayText(to, true)}`;

/** One line that says which number is used and, until it is the person's own, what is still needed. */
export function energyDensityText(e: EnergyDensity): string {
  if (e.source === "measured" && e.from && e.to) {
    return `1 kg of your weight is counted as ${e.kcalPerKg.toLocaleString("en-US")} kcal, measured on your ${e.days} logged days from ${rangeText(e.from, e.to)}.`;
  }
  const usual = `1 kg is counted as ${KCAL_PER_KG.toLocaleString("en-US")} kcal, the usual figure.`;
  if (e.loggedRun >= OWN_DENSITY_MIN_DAYS) {
    return `${usual} Your own number could not be measured on your ${e.loggedRun} logged days, because your weight moved too little or a week had no weigh-in.`;
  }
  return `${usual} Your own number needs ${OWN_DENSITY_MIN_DAYS} days in a row with all food logged and a weigh-in every week. You have ${e.loggedRun} so far.`;
}
