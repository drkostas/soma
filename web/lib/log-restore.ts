/**
 * Takes back a change to the food log (#1375). The routes that delete a row answer the whole row as
 * the database had it, the client keeps it for the few seconds undo is offered, and this puts it back
 * under its own id with every column, so a meal that comes back is the meal that was removed.
 */
import type { QueryFn } from "@/lib/db";

/** A row as `to_jsonb` gave it. Only the id is read here, the database checks the rest. */
export type LogRow = { id: number; [column: string]: unknown };

export interface LogChange {
  /** Rows to put back. */
  meals: LogRow[];
  drinks: LogRow[];
  /** Meals to remove, which the action being taken back had added. */
  removeMeals: number[];
}

const MAX_ROWS = 100;

const isRow = (v: unknown): v is LogRow => typeof v === "object" && v !== null && Number.isInteger((v as LogRow).id);

/** Reads `{ meals?, drinks?, remove_meals? }`, or null when it is not that or asks for nothing. */
export function parseLogChange(body: unknown): LogChange | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (v === undefined ? [] : Array.isArray(v) ? v : [null]);
  const meals = list(b.meals);
  const drinks = list(b.drinks);
  const removeMeals = list(b.remove_meals);
  if (![...meals, ...drinks].every(isRow) || !removeMeals.every(Number.isInteger)) return null;
  const count = meals.length + drinks.length + removeMeals.length;
  if (count === 0 || count > MAX_ROWS) return null;
  return { meals, drinks, removeMeals };
}

/** Applies it. A row whose id is already there is left alone, so a request sent twice adds nothing twice. */
export async function applyLogChange(sql: QueryFn, c: LogChange): Promise<{ meals: number; drinks: number; removed: number }> {
  const count = (rows: unknown) => (rows as unknown[]).length;
  const removed = c.removeMeals.length ? count(await sql`DELETE FROM meal_log WHERE id = ANY(${c.removeMeals}::int[]) RETURNING id`) : 0;
  const meals = c.meals.length
    ? count(await sql`INSERT INTO meal_log SELECT * FROM jsonb_populate_recordset(null::meal_log, ${JSON.stringify(c.meals)}::jsonb) ON CONFLICT (id) DO NOTHING RETURNING id`)
    : 0;
  const drinks = c.drinks.length
    ? count(await sql`INSERT INTO drink_log SELECT * FROM jsonb_populate_recordset(null::drink_log, ${JSON.stringify(c.drinks)}::jsonb) ON CONFLICT (id) DO NOTHING RETURNING id`)
    : 0;
  return { meals, drinks, removed };
}
