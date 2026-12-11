/**
 * A day's water and sodium (soma#1290), from macro-engine-core's hydration functions. This file
 * only chooses what they are given.
 *
 * - The drinks are the water log (water, coffee, tea) and the drink log (alcohol), and
 *   `dayEffectiveHydration` judges the day's totals, so the 500 mg caffeine allowance is a day's.
 * - The water target is 28 mL per kg from drinks (`computeWaterTarget`), against the latest plausible
 *   weigh-in on or before the day. With no weigh-in there is no target, never a stand-in weight.
 * - The sodium target is 1500 mg at rest plus 950 mg per litre of sweat (`computeSodiumTarget`). The
 *   sweat is Garmin's own daily figure (its hydration data's sweatLossInML, the sum of the day's
 *   activities). Garmin writes a row for every day and leaves that figure empty on a day with no
 *   activity, so an empty figure is no sweat, while a missing row is unknown and gives the rest target
 *   with `sweatMl` null.
 * - ⛔ Food's sodium is not tracked (meal items carry no sodium), so the only sodium counted is what
 *   was added to drinks. It is never shown as the day's sodium intake.
 */
import {
  BEVERAGES,
  beverageCaffeineMg,
  computeSodiumTarget,
  computeWaterTarget,
  dayEffectiveHydration,
  type BeverageKind,
  type DayHydration,
} from "macro-engine-core";
import type { QueryFn } from "./db";
import { orEmptyIfMissing } from "./missing-relation";
import { latestWeighIn } from "./weigh-ins";

export const BEVERAGE_KINDS = Object.keys(BEVERAGES) as BeverageKind[];

/** The largest single drink the log takes, and the most sodium added to one. */
export const MAX_DRINK_ML = 5000;
export const MAX_ADDED_SODIUM_MG = 10000;

export interface WaterEntry {
  id: number;
  loggedAt: string;
  kind: BeverageKind;
  volumeMl: number;
  caffeineMg: number;
  sodiumMg: number;
}

export interface AlcoholDrink {
  name: string;
  volumeMl: number;
  ethanolG: number;
}

export interface HydrationDay {
  date: string;
  entries: WaterEntry[];
  alcohol: AlcoholDrink[];
  /** The day's drinks added up, with the effective water. */
  totals: DayHydration;
  /** Sodium added to drinks. Food's sodium is not tracked, so this is never the day's sodium. */
  addedSodiumMg: number;
  /** Garmin's sweat loss for the day in mL, 0 when it recorded none, null when Garmin has no row. */
  sweatMl: number | null;
  weightKg: number | null;
  /** From drinks and in all, null without a weigh-in. */
  water: { beverageMl: number; totalMl: number } | null;
  sodiumTargetMg: number;
}

export function isBeverageKind(v: unknown): v is BeverageKind {
  return typeof v === "string" && (BEVERAGE_KINDS as string[]).includes(v);
}

export interface WaterInput {
  kind: BeverageKind;
  volumeMl: number;
  sodiumMg: number;
}

/** Checks a drink to log. Returns the drink, or what is wrong with it in words a person reads. */
export function parseWaterInput(body: unknown): { ok: true; value: WaterInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isBeverageKind(b.kind)) return { ok: false, error: `kind must be one of ${BEVERAGE_KINDS.join(", ")}` };
  const volumeMl = Number(b.volume_ml);
  if (!Number.isInteger(volumeMl) || volumeMl <= 0 || volumeMl > MAX_DRINK_ML) {
    return { ok: false, error: `volume_ml must be a whole number from 1 to ${MAX_DRINK_ML}` };
  }
  const sodiumMg = b.sodium_mg === undefined || b.sodium_mg === null ? 0 : Number(b.sodium_mg);
  if (!Number.isInteger(sodiumMg) || sodiumMg < 0 || sodiumMg > MAX_ADDED_SODIUM_MG) {
    return { ok: false, error: `sodium_mg must be a whole number from 0 to ${MAX_ADDED_SODIUM_MG}` };
  }
  return { ok: true, value: { kind: b.kind, volumeMl, sodiumMg } };
}

/** Pure: the day from what was read. */
export function buildHydrationDay(input: {
  date: string;
  entries: WaterEntry[];
  alcohol: AlcoholDrink[];
  sweatMl: number | null;
  weightKg: number | null;
}): HydrationDay {
  const totals = dayEffectiveHydration([
    ...input.entries.map((e) => ({ volumeMl: e.volumeMl, caffeineMg: e.caffeineMg })),
    ...input.alcohol.map((a) => ({ volumeMl: a.volumeMl, ethanolG: a.ethanolG })),
  ]);
  const sweatL = input.sweatMl === null ? 0 : input.sweatMl / 1000;
  return {
    date: input.date,
    entries: input.entries,
    alcohol: input.alcohol,
    totals,
    addedSodiumMg: input.entries.reduce((s, e) => s + e.sodiumMg, 0),
    sweatMl: input.sweatMl,
    weightKg: input.weightKg,
    water: input.weightKg !== null && input.weightKg > 0 ? computeWaterTarget(input.weightKg) : null,
    sodiumTargetMg: computeSodiumTarget({ sweatL }),
  };
}

/** Garmin's sweat loss for a day: its figure, 0 when the row has none, null when there is no row. */
export async function readSweatMl(sql: QueryFn, date: string): Promise<number | null> {
  const rows = (await sql`
    SELECT raw_json->>'sweatLossInML' AS sweat
    FROM garmin_raw_data
    WHERE endpoint_name = 'hydration_data' AND date = ${date}::date
    LIMIT 1
  `) as unknown as { sweat: string | null }[];
  if (rows.length === 0) return null;
  const ml = Number(rows[0].sweat);
  return rows[0].sweat === null || !Number.isFinite(ml) || ml < 0 ? 0 : Math.round(ml);
}

export async function readHydrationDay(sql: QueryFn, date: string): Promise<HydrationDay> {
  const [waterRows, alcoholRows, sweatMl, weighIn] = await Promise.all([
    orEmptyIfMissing(
      "nutrition/hydration",
      sql`
        SELECT id, logged_at, kind, volume_ml, caffeine_mg, sodium_mg
        FROM water_log WHERE date = ${date}::date ORDER BY logged_at, id
      `,
      [],
    ),
    orEmptyIfMissing(
      "nutrition/hydration",
      sql`
        SELECT name, quantity_ml, alcohol_grams
        FROM drink_log WHERE date = ${date}::date ORDER BY logged_at, id
      `,
      [],
    ),
    readSweatMl(sql, date),
    latestWeighIn(sql, date, "hydration"),
  ]);
  return buildHydrationDay({
    date,
    entries: (waterRows as Record<string, unknown>[]).map(toEntry),
    alcohol: (alcoholRows as Record<string, unknown>[]).map((r) => ({
      name: String(r.name),
      volumeMl: Math.round(Number(r.quantity_ml) || 0),
      ethanolG: Math.round((Number(r.alcohol_grams) || 0) * 10) / 10,
    })),
    sweatMl,
    weightKg: weighIn ? weighIn.weightKg : null,
  });
}

function toEntry(r: Record<string, unknown>): WaterEntry {
  return {
    id: Number(r.id),
    loggedAt: r.logged_at instanceof Date ? r.logged_at.toISOString() : String(r.logged_at),
    kind: r.kind as BeverageKind,
    volumeMl: Number(r.volume_ml),
    caffeineMg: Number(r.caffeine_mg),
    sodiumMg: Number(r.sodium_mg),
  };
}

/** Logs a drink on a day, with its caffeine from the package's beverage list. */
export async function logWater(sql: QueryFn, date: string, input: WaterInput): Promise<WaterEntry> {
  const caffeineMg = beverageCaffeineMg(input.kind, input.volumeMl);
  const rows = (await sql`
    INSERT INTO water_log (date, kind, volume_ml, caffeine_mg, sodium_mg)
    VALUES (${date}::date, ${input.kind}, ${input.volumeMl}, ${caffeineMg}, ${input.sodiumMg})
    RETURNING id, logged_at, kind, volume_ml, caffeine_mg, sodium_mg
  `) as Record<string, unknown>[];
  return toEntry(rows[0]);
}

/** Removes one logged drink. True when there was one. */
export async function deleteWater(sql: QueryFn, id: number): Promise<boolean> {
  const rows = (await sql`DELETE FROM water_log WHERE id = ${id} RETURNING id`) as unknown[];
  return rows.length > 0;
}
