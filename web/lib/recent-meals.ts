/**
 * The meals eaten lately, per meal slot, so a usual meal is one tap away (#1293). macro-engine-core's
 * `recentMealsBySlot` decides which meals are the same and how they rank; this module reads the log,
 * gives each meal the name both clients show, and logs one again.
 */
import { RECENT_MEAL_DAYS, recentMealsBySlot, type LoggedMeal, type RecentMeal } from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { autoMealName } from "@/lib/meal-name";
import type { MealItem } from "@/lib/meal-types";
import { orEmptyIfMissing } from "@/lib/missing-relation";

const ROUTE = "nutrition/recent-meals";

/** What a client shows and sends back: `id` is the meal_log row to log again. */
export interface RecentMealView {
  id: number;
  slot: string;
  name: string;
  lastDate: string;
  count: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

/** A recent meal as the clients read it. The preset's name wins, then the names of the foods in it. */
export function recentMealView(m: RecentMeal, names: ReadonlyMap<string, string>, presets: ReadonlyMap<string, string>): RecentMealView {
  const items = m.items.map((i) => ({ ...i, name: (i.ingredient_id ? names.get(i.ingredient_id) : undefined) ?? i.name ?? undefined })) as MealItem[];
  return {
    id: Number(m.lastId),
    slot: m.slot,
    name: (m.presetMealId ? presets.get(m.presetMealId) : undefined) ?? autoMealName(items),
    lastDate: m.lastDate,
    count: m.count,
    calories: m.calories,
    protein: m.protein,
    carbs: m.carbs,
    fat: m.fat,
    fiber: m.fiber,
  };
}

/** The recent meals of every slot up to `today`, the person's own day. Empty without the tables. */
export async function readRecentMeals(sql: QueryFn, today: string): Promise<Record<string, RecentMealView[]>> {
  const rows = (await orEmptyIfMissing(
    ROUTE,
    sql`
      SELECT id, date::text AS date, meal_slot, items, calories, protein, carbs, fat, fiber, logged_at, planned,
             preset_meal_id, portion_multiplier
      FROM meal_log
      WHERE date BETWEEN ${today}::date - ${RECENT_MEAL_DAYS}::int AND ${today}::date`,
    [],
  )) as LoggedMeal[];
  if (rows.length === 0) return {};
  const [ingredients, presets] = await Promise.all([
    orEmptyIfMissing(ROUTE, sql`SELECT id, name FROM ingredients`, []),
    orEmptyIfMissing(ROUTE, sql`SELECT id, name FROM preset_meals`, []),
  ]);
  const byId = (r: unknown) => new Map((r as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  const names = byId(ingredients);
  const presetNames = byId(presets);
  return Object.fromEntries(
    Object.entries(recentMealsBySlot(rows, { today })).map(([slot, meals]) => [slot, meals.map((m) => recentMealView(m, names, presetNames))]),
  );
}

/**
 * Log a meal again as it was: the same foods, portions and macros, on another date or slot. The row is
 * copied in the database, so nothing about it is worked out twice. How the first one was weighed and
 * what was noted about it stay with the first one. Null when there is no such meal.
 */
export async function logAgain(sql: QueryFn, id: number, date: string, slot: string, planned: boolean): Promise<number | null> {
  await sql`INSERT INTO nutrition_day (date) VALUES (${date}) ON CONFLICT (date) DO NOTHING`;
  const rows = (await sql`
    INSERT INTO meal_log (date, meal_slot, source, preset_meal_id, portion_multiplier, items, calories, protein, carbs, fat, fiber, planned)
    SELECT ${date}::date, ${slot}, source, preset_meal_id, portion_multiplier, items, calories, protein, carbs, fat, fiber, ${planned}
    FROM meal_log WHERE id = ${id}
    RETURNING id`) as { id: number }[];
  return rows[0]?.id ?? null;
}
