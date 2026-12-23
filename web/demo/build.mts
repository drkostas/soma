/**
 * Fill an empty database with the demo: the invented athlete's raw days, and then everything soma
 * works out from them, with soma's own functions.
 *
 *   createdb demo && psql demo -f lib/db/schema.sql
 *   DATABASE_URL=postgres://localhost/demo npx tsx demo/build.mts [YYYY-MM-DD]
 *
 * The derived tables are computed here and not written by hand, so a feature that changes a
 * calculation changes the demo too. It refuses a database that is not on this machine or that
 * already holds anything, and publish.sh copies the finished database to the demo's host.
 */
import { getDb } from "../lib/db";
import { enrichNewWorkouts } from "../lib/hevy-enrich-run";
import { computeHevyLoads } from "../lib/training-load";
import { backfillLoadFromHistory, computeAndStorePmc } from "../lib/pmc-stream";
import { processDay } from "../lib/garmin-parse-day";
import { updateFitnessTrajectory } from "../lib/fitness-stream";
import { updateBodyComp } from "../lib/body-comp-stream";
import { computeDailyReadiness } from "../lib/readiness-stream";
import { runReadinessCalibration } from "../lib/readiness-calibration";
import { fitFromDb } from "../lib/banister";
import { storePlan } from "../lib/plan-generator";
import { getRouteSamples } from "../lib/activity-routes";
import { closePastDays } from "../lib/close-day";
import { recordMilestones } from "../lib/reviews";
import * as A from "./athlete";
import * as F from "./food";
import { accountRows, otherRow, rawDay, runRows } from "./garmin";

const url = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1", "[::1]", ""].includes(url.hostname)) throw new Error("the demo is built in a database on this machine, never in place");
// The UTC day, so the newest day is never one that has not begun for most visitors.
const today = process.argv[2] ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`not a date: ${today}`);

const sql = getDb();
const client = sql as unknown as { query(text: string, params: unknown[]): Promise<Record<string, unknown>[]> };

/** Insert rows of one shape. Only the columns the rows name are written, so the rest keep their defaults. */
async function insert(table: string, rows: object[]): Promise<void> {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]).join(", ");
  for (let i = 0; i < rows.length; i += 500) {
    await client.query(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + 500))]);
  }
}
async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  const result = await work();
  console.log(`[demo] ${name} (${Date.now() - t0} ms)`);
  return result;
}
/** Run `work` for each item, a few at once, so a year of days takes seconds. */
async function each<T>(items: T[], work: (item: T) => Promise<unknown>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let i = queue.shift(); i !== undefined; i = queue.shift()) await work(i); }));
}
const lastDays = (n: number) => Array.from({ length: n }, (_, i) => A.shiftDay(today, i - n + 1));
const at = (iso: string, hhmm: string) => `${iso} ${hhmm}:00+02`;

const [{ n: held }] = await sql`SELECT (SELECT count(*) FROM hevy_raw_data) + (SELECT count(*) FROM garmin_raw_data) + (SELECT count(*) FROM nutrition_day) AS n`;
if (Number(held) !== 0) throw new Error("this database already holds data; the demo is built in an empty one");

/** How many of the newest runs carry a point-by-point record. The route map shows 40. */
const MAPPED = 40;
const days = lastDays(A.HISTORY_DAYS);
const runs = days.map(A.runOn).filter((r) => r !== null);
const gym = days.map(A.gymOn).filter((g) => g !== null);

await step("raw days", async () => {
  await insert("garmin_raw_data", [...days.flatMap(rawDay), ...accountRows(today)].map((r) => ({ ...r, synced_at: at(r.date, "23:10") })));
  const detailed = new Set(runs.slice(-MAPPED).map((r) => r.id));
  await insert("garmin_activity_raw", runs.flatMap((r) => runRows(r, detailed.has(r.id))));
  await insert("garmin_activity_raw", days.map(A.otherActivityOn).filter((a) => a !== null).map(otherRow));
  await insert("hevy_raw_data", gym.map((g) => ({ hevy_id: g.id, endpoint_name: "workout", raw_json: g.workout, synced_at: g.end })));
});

await step("nutrition profile", async () => {
  const from = lastDays(365)[0];
  const phases = [...new Set(lastDays(365).map(A.phaseStart))];
  await insert("nutrition_profile", [{
    id: 1, weight_kg: A.weightTrend(today), height_cm: A.HEIGHT_CM, age: Number(today.slice(0, 4)) - A.BIRTH_YEAR, sex: "male", activity_level: "moderate",
    goal: A.isCutting(today) ? "cut" : "bulk", target_calories: A.dayOf(today).total - A.deficitOn(today), target_protein: Math.round(2 * A.weightTrend(today)), target_carbs: 270, target_fat: Math.round(0.8 * A.weightTrend(today)), target_fiber: 34,
    estimated_bf_pct: A.bodyFat(today), estimated_ffm_kg: Math.round(A.weightTrend(today) * (100 - A.bodyFat(today))) / 100, target_bf_pct: 15.5, target_date: A.shiftDay(A.phaseStart(today), 182),
    tdee_estimate: 2850, tdee_confidence: "high", daily_deficit: Math.abs(A.deficitOn(today)), protein_g_per_kg: 2, fat_g_per_kg: 0.8, step_goal: 10000, creatine_dose_g: 5, creatine_start_date: from,
    vo2max: A.watchVo2max(today), deficit_mode: A.isCutting(today) ? "standard" : "bulk", deficit_phase_start_date: A.isCutting(today) ? A.phaseStart(today) : null,
    reminders: [{ id: "weigh_in", time: "07:00", enabled: true }, { id: "lunch", time: "13:30", enabled: true }, { id: "dinner", time: "19:30", enabled: true }],
  }]);
  await insert("nutrition_mode_log", phases.map((d) => ({ mode: A.isCutting(d) ? "standard" : "bulk", effective_date: d, changed_at: at(d, "09:00") })));
});

await step("health, sleep and weight", () => each(days, (d) => processDay(sql, d)));
await step("gym sessions", () => enrichNewWorkouts(sql, new Date(at(today, "23:00"))));
await step("training load", async () => { await computeHevyLoads(sql); await backfillLoadFromHistory(sql); await computeAndStorePmc(sql); });
await step("race results", () => insert("race_result", A.raceResults(days[0], today)));
await step("fitness fit", () => fitFromDb(sql));
await step("fitness trend", async () => { const d = lastDays(180); await each(d, (x) => updateFitnessTrajectory(sql, x)); await each(d, (x) => updateBodyComp(sql, x)); });
await step("readiness", async () => {
  // Once with equal weights, for the calibration to learn from, and the recent mornings again with what it learned.
  await each(lastDays(200), (d) => computeDailyReadiness(sql, d));
  await runReadinessCalibration(sql);
  await each(lastDays(30), (d) => computeDailyReadiness(sql, d));
});
await step("routes", () => getRouteSamples(sql, runs.slice(-MAPPED).map((r) => r.id)));

await step("training plans", async () => {
  const next = A.raceFor(today);
  for (const race of [A.shiftDay(next, -A.RACE_EVERY_DAYS), next]) {
    const plan = A.planFor(race);
    const id = await storePlan(sql, plan);
    await sql`UPDATE training_plan SET status = ${race === next ? "active" : "inactive"}, created_at = ${at(A.shiftDay(plan.days[0].day_date, -2), "18:00")}::timestamptz WHERE id = ${id}`;
    for (const d of plan.days) {
      const run = d.day_date <= today ? A.runOn(d.day_date) : null;
      if (run) await sql`UPDATE training_plan_day SET completed = true, actual_distance_km = ${run.distanceM / 1000}, actual_duration_min = ${run.durationS / 60} WHERE plan_id = ${id} AND day_date = ${d.day_date}`;
    }
  }
});

await step("food", async () => {
  await insert("ingredients", F.FOODS.map(([id, name, category, kcal, p, c, f, fib]) => ({
    id, name, category, calories_per_100g: kcal, protein_per_100g: p, carbs_per_100g: c, fat_per_100g: f, fiber_per_100g: fib, is_raw: F.RAW.has(id), source: "usda", status: "confirmed",
  })));
  const eaten = lastDays(365);
  await insert("nutrition_day", eaten.map((d) => {
    const w = A.weightTrend(d), protein = Math.round(2 * w), fat = Math.round(0.8 * w), target = A.dayOf(d).total - A.deficitOn(d);
    return { date: d, plan: {}, target_calories: target, target_protein: protein, target_fat: fat, target_carbs: Math.round((target - protein * 4 - fat * 9) / 4), target_fiber: 34, deficit_used: A.deficitOn(d), step_goal: 10000, selected_workouts: A.gymOn(d) ? [A.gymOn(d)!.title] : [] };
  }));
  const meals = eaten.flatMap((d) => (Object.keys(F.SHARE) as F.Slot[])
    // The newest day is still going on, so its dinner is not eaten yet.
    .filter((slot) => d < today || slot === "breakfast" || slot === "lunch")
    .map((slot) => {
      const { recipe, items } = F.mealOn(d, slot);
      return { date: d, meal_slot: slot, source: "preset", preset_meal_id: recipe.id, portion_multiplier: 1, items, ...F.sum(items), logged_at: at(d, F.AT[slot]) };
    }));
  await insert("meal_log", meals);
  await insert("preset_meals", F.RECIPES.map((r) => {
    const items = r.items.map(([id, g]) => F.weigh(id, g)), t = F.sum(items);
    return {
      id: r.id, name: r.name, meal_slot: r.slot, tags: [r.slot], is_system: true, use_count: meals.filter((m) => m.preset_meal_id === r.id).length,
      items: { ...t, items: r.items.map(([ingredient_id, grams]) => ({ ingredient_id, grams })) }, total_calories: t.calories, total_protein: t.protein, total_carbs: t.carbs, total_fat: t.fat, total_fiber: t.fiber,
    };
  }));
  await insert("drink_log", eaten.filter((d) => A.weekday(d) === 5 && d < today && A.chance(`wine:${d}`) < 0.5).map((d) => ({
    date: d, drink_type: "wine_red", name: "Red wine (glass)", quantity: 1, quantity_ml: 150, calories: 125, carbs: 3.8, alcohol_grams: 15.6, fat_oxidation_pause_hours: 2.2, logged_at: at(d, "20:15"),
  })));
  await insert("water_log", lastDays(60).flatMap((d) => [["08:20", "coffee", 240, 95], ["10:30", "water", 500, 0], ["14:00", "water", 600, 0], ["17:40", "water", 750, 0]].map(([t, kind, ml, caffeine]) => ({
    date: d, logged_at: at(d, String(t)), kind, volume_ml: ml, caffeine_mg: caffeine, sodium_mg: 0,
  }))));
});
await step("closed days", async () => {
  // Every past day has settled, so the settling rule needs no wait here.
  await sql`UPDATE daily_health_summary SET updated_at = ((date + 1)::timestamp AT TIME ZONE 'UTC') + interval '6 hours'`;
  const r = await closePastDays(sql, today);
  if (r.failed.length || r.waiting) throw new Error(`days not closed: ${JSON.stringify(r)}`);
});

await step("check-ins and measurements", async () => {
  const mornings = lastDays(90);
  await insert("morning_checkin", mornings.map((d) => ({ date: d, ...A.morningAnswers(d), recorded_at: at(d, "07:15") })));
  await insert("training_effort", mornings.filter((d) => d < today).map((d) => ({ date: d, rpe: A.effortOn(d), recorded_at: at(d, "21:00") })));
  await insert("body_fat_measurement", lastDays(365).filter((d) => d.endsWith("-05")).map((d) => ({ measured_on: d, method: "caliper", body_fat_pct: A.bodyFat(d), weight_kg: Math.round(A.weightTrend(d) * 10) / 10 })));
});
await step("milestones", () => recordMilestones(sql, today));

await step("sync history", async () => {
  // The day's runs of the hourly sync, so that the Sync page shows what it is for.
  const hours = lastDays(2).flatMap((d) => ["06:10", "12:10", "18:10"].map((t, i) => ({
    sync_type: "full_pipeline", status: "success", records_synced: 12 + i * 3, started_at: at(d, t), completed_at: `${d} ${t}:48+02`,
  })));
  await insert("sync_log", hours.filter((h) => Date.parse(h.started_at.replace(" ", "T").replace("+02", "+02:00")) < Date.now()));
  // Every session is on Garmin but the newest, which waits for the next sync.
  await insert("activity_sync_log", gym.slice(0, -1).map((g) => ({
    source_platform: "hevy", source_id: g.id, destination: "garmin", destination_id: String(20_000_000_003 + A.dayNumber(g.date) * 10), status: "sent", processed_at: g.end,
  })));
});
console.log(`[demo] built for ${today}: ${runs.length} runs, ${gym.length} gym sessions`);
process.exit(0);
