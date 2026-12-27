/**
 * Closing a nutrition day: what was eaten, and the target and burn worked out again from what the
 * day really held.
 *
 * Through the day the plan route plans with predictions: the steps the day is expected to reach,
 * the planned run, the workouts selected. Once the day is over those predictions are wrong in
 * both directions, and the 7-day trend and the adaptive TDEE read a past day's burn from its
 * stored `tdee_used` (or `target_calories + deficit_used`). So closing the day rewrites them from
 * the actuals, with a skipped run or workout counted as nothing (soma#116).
 *
 * The Python pipeline's close_yesterday did this for every unclosed past day until it was deleted
 * with the Python engine on 13 Jul 2026 (c599de4). Nothing had replaced it, so no past day was
 * reconciled after that. This is its TypeScript port, shared by the close-day route (closed by
 * the user) and the sync pipeline (closed automatically).
 */
import { applyModeFloor, computeActualTarget, isRefeedDay, type FloorBreachType, type Mode } from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { athleteTz } from "@/lib/athlete-tz";
import { bodyCompositionOn } from "@/lib/body-composition";
import { modeOn, readModes } from "@/lib/diet-mode";
import { latestWeighIn } from "@/lib/weigh-ins";

/** Steps a run is assumed to take per km when Garmin's summary does not record them. */
export const RUN_STEPS_PER_KM = 1300;

/** The Garmin activity types that count as a run for the day's burn. */
export const RUN_TYPE_KEYS = ["running", "treadmill_running", "trail_running", "track_running"] as const;

export interface EnergyFloor {
  softFloor: number;
  hardFloor: number;
  breach: FloorBreachType;
  ffmKg: number;
  /** Which floor applied: aggressive, injured, or the standard one for every other mode. */
  mode: "standard" | "aggressive" | "injured";
  /** The target before the floor raised it, or null when it did not. */
  raisedFrom: number | null;
}

/**
 * macro-engine-core's energy floor for a day's target in its mode (applyModeFloor). The standard
 * floor's hard line is the higher of the resting burn of the fat-free mass (Cunningham) and 25 kcal
 * per kg of it plus the day's exercise; the aggressive floor's is only the second, with the resting
 * burn a soft floor that warns; the injured floor's is 30 kcal per kg plus exercise, never below the
 * resting burn. Reverse, maintenance and bulk use the standard floor. Null without a fat-free mass.
 */
export function energyFloor(targetKcal: number, ffmKg: number | null, exerciseKcal: number, mode: Mode): EnergyFloor | null {
  if (ffmKg === null || !(ffmKg > 0)) return null;
  const f = applyModeFloor(targetKcal, ffmKg, Math.max(0, exerciseKcal), mode);
  return {
    softFloor: f.softFloor,
    hardFloor: f.hardFloor,
    breach: f.breachType,
    ffmKg,
    mode: f.floor,
    raisedFrom: f.breachType === "hard" ? targetKcal : null,
  };
}

/** What the day really held, read from Garmin and Hevy. */
export interface DayActivity {
  /** The day's step count from Garmin, or null when Garmin has no summary for the day. */
  steps: number | null;
  runCalories: number;
  /** The steps the day's runs took: Garmin's own count, or distance × RUN_STEPS_PER_KM without it. */
  runSteps: number;
  runDistanceKm: number;
  gymCalories: number;
  gymByTitle: Record<string, number>;
}

export interface EatenTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

export interface ReconcileInput {
  activity: DayActivity;
  /** The run counts only when the day's run was switched on. */
  runEnabled: boolean;
  /** A full day's resting burn from Garmin, or null when none is known. */
  bmr: number | null;
  /** Body weight on the day (the latest plausible weigh-in on or before it), or null. */
  weightKg: number | null;
  /** The deficit the day was planned with, or null when it was never planned. */
  deficitUsed: number | null;
  /** The day's target was set by hand, so it is kept. */
  manualOverride: boolean;
  /** The day's planned protein and fat in grams; carbs take the calories left over. */
  targetProtein: number | null;
  targetFat: number | null;
  /** The fat-free mass on the day, for the energy floor, or null when it is unknown. */
  ffmKg?: number | null;
  /** The diet mode on the day, for the energy floor. */
  mode?: Mode;
}

export interface Reconciled {
  /** The burn from the actuals, or null without a BMR or a weight. */
  tdee: number | null;
  /** The target from that burn less the planned deficit, or null when it is kept as it was. */
  target: number | null;
  /** Carbs from the calories the target leaves after protein and fat, or null when not recomputed. */
  targetCarbs: number | null;
  /** Why the target was left alone, when it was. */
  keptBecause: "manual_override" | "no_bmr" | "no_weight" | "no_steps" | "no_deficit" | null;
  /** The energy floor, when the fat-free mass is known and the target was recomputed. */
  floor?: EnergyFloor | null;
  /** The deficit the target leaves once the floor has acted, when the target was recomputed. */
  deficit?: number | null;
}

/** The target and burn a finished day's actuals give. Pure, so every rule is testable. */
export function reconcile(input: ReconcileInput): Reconciled {
  const { activity, bmr, weightKg } = input;
  if (bmr === null || bmr <= 0) return { tdee: null, target: null, targetCarbs: null, keptBecause: "no_bmr" };
  if (weightKg === null || weightKg <= 0) {
    return { tdee: null, target: null, targetCarbs: null, keptBecause: "no_weight" };
  }
  // No step count is not zero steps: the day never reached Garmin, so its burn is unknown.
  if (activity.steps === null) return { tdee: null, target: null, targetCarbs: null, keptBecause: "no_steps" };
  const { target, tdee } = computeActualTarget({
    bmr,
    actualSteps: activity.steps,
    weightKg,
    actualRunCal: input.runEnabled ? activity.runCalories : 0,
    actualGymCal: activity.gymCalories,
    deficitUsed: input.deficitUsed ?? 0,
    runSteps: input.runEnabled ? activity.runSteps : 0,
  });
  if (input.manualOverride) return { tdee, target: null, targetCarbs: null, keptBecause: "manual_override" };
  if (input.deficitUsed === null) return { tdee, target: null, targetCarbs: null, keptBecause: "no_deficit" };
  const exercise = (input.runEnabled ? activity.runCalories : 0) + activity.gymCalories;
  const floor = energyFloor(target, input.ffmKg ?? null, exercise, input.mode ?? "standard");
  const floored = floor?.breach === "hard" ? floor.hardFloor : target;
  const carbs =
    input.targetProtein !== null && input.targetFat !== null
      ? Math.max(0, Math.round((floored - input.targetProtein * 4 - input.targetFat * 9) / 4))
      : null;
  // Negative is a surplus: a bulk, or a floor above the day's burn.
  return { tdee, target: floored, targetCarbs: carbs, keptBecause: null, floor, deficit: tdee - floored };
}

/** When a food day was closed, from its stored row, or null while it is open. */
export function closedAt(row: { status?: unknown; plan?: unknown } | null | undefined): string | null {
  if (row?.status !== "closed") return null;
  const plan = typeof row.plan === "string" ? JSON.parse(row.plan) : row.plan;
  return plan?.reconciled?.reconciled_at ?? null;
}

/**
 * The day's steps, runs and gym work. A workout deleted in Hevy (lib/hevy-deleted) is left out,
 * except on a day closed before it was hidden (`closed`, see closedAt), which keeps its numbers.
 */
export async function readDayActivity(sql: QueryFn, date: string, closed: string | null = null): Promise<DayActivity> {
  const [stepRows, runRows, gymRows] = await Promise.all([
    sql`SELECT total_steps FROM daily_health_summary WHERE date = ${date}`,
    sql`
      SELECT COALESCE(SUM((raw_json->>'calories')::float), 0) AS calories,
             COALESCE(SUM((raw_json->>'distance')::float), 0) AS distance_m,
             COALESCE(SUM(COALESCE((raw_json->>'steps')::float,
                                   (raw_json->>'distance')::float / 1000 * ${RUN_STEPS_PER_KM})), 0) AS steps
      FROM garmin_activity_raw
      WHERE endpoint_name = 'summary'
        AND raw_json->'activityType'->>'typeKey' = ANY(${[...RUN_TYPE_KEYS]})
        AND (raw_json->>'startTimeLocal')::date = ${date}::date
    `,
    sql`
      SELECT we.hevy_title, we.calories FROM workout_enrichment we
      WHERE we.workout_date = ${date}::date
        AND EXISTS (
          SELECT 1 FROM hevy_raw_data h
          WHERE h.hevy_id = we.hevy_id
            AND (h.endpoint_name = 'workout'
              OR (h.endpoint_name = 'workout_deleted' AND h.synced_at > ${closed}::timestamptz)))
    `,
  ]);
  const gymByTitle: Record<string, number> = {};
  let gymCalories = 0;
  for (const r of gymRows) {
    const kcal = Math.round(Number(r.calories) || 0);
    gymCalories += kcal;
    if (r.hevy_title) gymByTitle[String(r.hevy_title)] = (gymByTitle[String(r.hevy_title)] ?? 0) + kcal;
  }
  const steps = stepRows[0]?.total_steps;
  return {
    steps: steps === null || steps === undefined ? null : Number(steps),
    runCalories: Math.round(Number(runRows[0]?.calories) || 0),
    runSteps: Math.round(Number(runRows[0]?.steps) || 0),
    runDistanceKm: Math.round((Number(runRows[0]?.distance_m) || 0) / 100) / 10,
    gymCalories,
    gymByTitle,
  };
}

/**
 * A full day's resting burn: the newest Garmin BMR on or before the date. Values of 1500 or less
 * are partial days (Garmin adds to it as the day goes on), so they are passed over.
 */
export async function fullDayBmr(sql: QueryFn, date: string): Promise<number | null> {
  const rows = await sql`
    SELECT bmr_kilocalories FROM daily_health_summary
    WHERE date <= ${date}::date AND bmr_kilocalories > 1500
    ORDER BY date DESC LIMIT 1
  `;
  const bmr = Number(rows[0]?.bmr_kilocalories);
  return bmr > 0 ? Math.round(bmr) : null;
}

async function eatenOn(sql: QueryFn, date: string): Promise<EatenTotals> {
  const [m, d] = await Promise.all([
    sql`
      SELECT COALESCE(SUM(calories), 0) AS calories, COALESCE(SUM(protein), 0) AS protein,
             COALESCE(SUM(carbs), 0) AS carbs, COALESCE(SUM(fat), 0) AS fat,
             COALESCE(SUM(fiber), 0) AS fiber
      FROM meal_log WHERE date = ${date}
    `,
    sql`SELECT COALESCE(SUM(calories), 0) AS calories, COALESCE(SUM(carbs), 0) AS carbs FROM drink_log WHERE date = ${date}`,
  ]);
  return {
    calories: Math.round(Number(m[0].calories) + Number(d[0].calories)),
    protein: Math.round(Number(m[0].protein)),
    carbs: Math.round(Number(m[0].carbs) + Number(d[0].carbs)),
    fat: Math.round(Number(m[0].fat)),
    fiber: Math.round(Number(m[0].fiber)),
  };
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

export interface ClosedDay {
  date: string;
  eaten: EatenTotals;
  activity: DayActivity;
  reconciled: Reconciled;
}

/**
 * Close one day: store what was eaten, the actuals, and the target and burn they give, and mark
 * it closed by `closedBy`. Returns null for a day with no row or one already closed, so a second
 * close changes nothing. The previous target is kept in `plan.reconciled`, so the change can be
 * read back.
 */
export async function closeDay(sql: QueryFn, date: string, closedBy: "user" | "auto"): Promise<ClosedDay | null> {
  const rows = await sql`
    SELECT status, run_enabled, selected_workouts, plan, deficit_used, target_calories,
           target_protein, target_fat, manual_override
    FROM nutrition_day WHERE date = ${date}
  `;
  const row = rows[0];
  if (!row || row.status === "closed") return null;

  const [eaten, activity, bmr, weighIn, body, modes] = await Promise.all([
    eatenOn(sql, date),
    readDayActivity(sql, date),
    fullDayBmr(sql, date),
    latestWeighIn(sql, date, "close-day"),
    bodyCompositionOn(sql, date, "close-day"),
    readModes(sql),
  ]);
  const reconciled = reconcile({
    activity,
    runEnabled: row.run_enabled ?? true,
    bmr,
    weightKg: weighIn?.weightKg ?? null,
    deficitUsed: num(row.deficit_used),
    manualOverride: row.manual_override === true,
    targetProtein: num(row.target_protein),
    targetFat: num(row.target_fat),
    ffmKg: body?.ffmKg ?? null,
    mode: modeOn(modes.profileMode, modes.log, date),
  });

  // A day eaten at maintenance, high in carbohydrate and low in fat is a refeed (macro-engine-core's
  // isRefeedDay), which the deficit-day counter credits. Judged only with a burn and a weight.
  const weightKg = weighIn?.weightKg ?? null;
  const refeed = reconciled.tdee !== null && reconciled.tdee > 0 && weightKg !== null && eaten.calories > 0
    ? isRefeedDay({ kcal: eaten.calories, tdee: reconciled.tdee, carbsG: eaten.carbs, fatG: eaten.fat, weightKg })
    : false;

  const selected: string[] = Array.isArray(row.selected_workouts) ? row.selected_workouts : [];
  const existing = (typeof row.plan === "string" ? JSON.parse(row.plan) : row.plan) ?? {};
  const plan = {
    ...existing,
    reconciled: {
      actual_steps: activity.steps,
      actual_run_calories: activity.runCalories,
      actual_run_steps: activity.runSteps,
      actual_gym_calories: activity.gymCalories,
      actual_gym_details: activity.gymByTitle,
      unmatched_workouts: selected.filter((w) => !(w in activity.gymByTitle)),
      actual_total_burn: reconciled.tdee,
      old_target_calories: num(row.target_calories),
      new_target_calories: reconciled.target,
      target_kept_because: reconciled.keptBecause,
      energy_floor: reconciled.floor ?? null,
      reconciled_at: new Date().toISOString(),
    },
  };

  await sql`
    UPDATE nutrition_day SET
      actual_calories = ${eaten.calories},
      actual_protein  = ${eaten.protein},
      actual_carbs    = ${eaten.carbs},
      actual_fat      = ${eaten.fat},
      actual_fiber    = ${eaten.fiber},
      target_calories = COALESCE(${reconciled.target}, target_calories),
      target_carbs    = COALESCE(${reconciled.targetCarbs}, target_carbs),
      tdee_used       = COALESCE(${reconciled.tdee}, tdee_used),
      deficit_used    = COALESCE(${reconciled.deficit ?? null}, deficit_used),
      is_refeed       = ${refeed},
      plan            = ${JSON.stringify(plan)},
      status          = 'closed',
      closed_by       = ${closedBy}
    WHERE date = ${date} AND status IS DISTINCT FROM 'closed'
  `;
  return { date, eaten, activity, reconciled };
}

/** A day with no Garmin update after it ended is closed with what is known after this many days. */
export const SETTLE_DAYS = 3;

/**
 * Close every past day still open whose data has settled, oldest first, as the sync pipeline does
 * each run. A day has settled once Garmin's summary of it was updated after the day ended (the
 * ingest reads the day again once it is over), or once it is SETTLE_DAYS old, after which no
 * update is coming. Closing earlier would freeze the step count of a watch that had not synced.
 * A day that fails is left open and named, and the rest go on.
 */
export async function closePastDays(
  sql: QueryFn,
  today: string,
  tz: string = athleteTz(),
): Promise<{ closed: number; waiting: number; failed: string[] }> {
  const open = await sql`
    SELECT n.date::text AS date,
           (h.updated_at >= ((n.date + 1)::timestamp AT TIME ZONE ${tz})
            OR n.date <= ${today}::date - ${SETTLE_DAYS}::int) AS settled
    FROM nutrition_day n
    LEFT JOIN daily_health_summary h ON h.date = n.date
    WHERE n.date < ${today}::date AND n.status IS DISTINCT FROM 'closed'
    ORDER BY n.date
  `;
  let closed = 0;
  let waiting = 0;
  const failed: string[] = [];
  for (const r of open) {
    if (r.settled !== true) {
      waiting++;
      continue;
    }
    try {
      if (await closeDay(sql, String(r.date), "auto")) closed++;
    } catch (e) {
      failed.push(`${r.date}: ${(e as Error).message}`);
    }
  }
  return { closed, waiting, failed };
}
