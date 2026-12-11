/**
 * A person's own estimate of a day they did not log (#1293). It replaces the intake that
 * macro-engine-core's `reconcile` would otherwise spread from the weight change over that day, and
 * the day is shown as estimated. It is never a logged day: it adds nothing to the meal log or to
 * protein, carbs and fat, and the streak and the reviews do not count it.
 */
import type { QueryFn } from "@/lib/db";
import { orEmptyIfMissing } from "@/lib/missing-relation";

const ROUTE = "nutrition/day-estimate";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_ESTIMATE_KCAL = 15000;

/** The estimates from `from` to `to`, both included, by date. Empty on a database without the table. */
export async function readDayEstimates(sql: QueryFn, from: string, to: string): Promise<Map<string, number>> {
  const rows = (await orEmptyIfMissing(
    ROUTE,
    sql`SELECT date::text AS date, kcal FROM day_estimate WHERE date BETWEEN ${from}::date AND ${to}::date`,
    [],
  )) as { date: string; kcal: number }[];
  return new Map(rows.map((r) => [r.date, Number(r.kcal)]));
}

export interface DayEstimateInput {
  date: string;
  kcal: number;
  note: string | null;
}

/** Checks an estimate: a date no later than today and a whole number of kcal from 0 to 15,000. */
export function parseDayEstimate(body: unknown, today: string): { ok: true; value: DayEstimateInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.date !== "string" || !ISO_DATE.test(b.date)) return { ok: false, error: "date must be a date like 2026-12-11" };
  if (b.date > today) return { ok: false, error: "date cannot be after today" };
  const kcal = Number(b.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > MAX_ESTIMATE_KCAL) {
    return { ok: false, error: `kcal must be a number from 0 to ${MAX_ESTIMATE_KCAL}` };
  }
  const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 300) : null;
  return { ok: true, value: { date: b.date, kcal: Math.round(kcal), note } };
}

export async function saveDayEstimate(sql: QueryFn, e: DayEstimateInput): Promise<void> {
  await sql`
    INSERT INTO day_estimate (date, kcal, note) VALUES (${e.date}::date, ${e.kcal}, ${e.note})
    ON CONFLICT (date) DO UPDATE SET kcal = EXCLUDED.kcal, note = EXCLUDED.note, created_at = now()`;
}

export async function deleteDayEstimate(sql: QueryFn, date: string): Promise<boolean> {
  const rows = (await sql`DELETE FROM day_estimate WHERE date = ${date}::date RETURNING date`) as unknown[];
  return rows.length > 0;
}
