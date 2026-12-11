/**
 * Injury nutrition (soma#1290), from macro-engine-core's injured module.
 *
 * ⛔ GUIDANCE ONLY, as in macro-engine's own app. The protein per kg for the injury type and the
 * supplements its module names are shown, and the day's targets do not change. The injured diet
 * mode's energy floor (30 kcal per kg of fat-free mass plus the day's exercise) is already applied
 * to the target by close-day's energyFloor, so it is not repeated here.
 *
 * The phase comes from the days since the injury (classifyInjuryPhase): acute for the first 10,
 * subacute to 6 weeks, chronic after. Protein is the type's own figure (2.2 to 2.5 g per kg) or the
 * day's own protein target per kg when that is higher, against the latest plausible weigh-in.
 */
import {
  ALL_INJURY_TYPES,
  classifyInjuryPhase,
  getInjuryModule,
  injuryProteinGPerKg,
  type InjuryNutritionModule,
  type InjuryPhase,
  type InjuryType,
  type Mode,
} from "macro-engine-core";
import type { QueryFn } from "./db";
import { orEmptyIfMissing } from "./missing-relation";
import { modeOn, readModes } from "./diet-mode";
import { latestWeighIn } from "./weigh-ins";

export interface InjuryRecord {
  id: number;
  injuryDate: string;
  type: InjuryType;
  notes: string | null;
}

export interface InjuryGuidance {
  injury: InjuryRecord;
  phase: InjuryPhase;
  daysSince: number;
  proteinGPerKg: number;
  /** At the day's weight, null without a weigh-in. */
  proteinG: number | null;
  module: InjuryNutritionModule;
}

export interface InjuryState {
  mode: Mode;
  active: InjuryGuidance | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function utc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function isInjuryType(v: unknown): v is InjuryType {
  return typeof v === "string" && (ALL_INJURY_TYPES as readonly string[]).includes(v);
}

/** Checks an injury to log. The date may not be after `today`. */
export function parseInjuryInput(
  body: unknown,
  today: string,
): { ok: true; value: { injuryDate: string; type: InjuryType; notes: string | null } } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isInjuryType(b.type)) return { ok: false, error: `type must be one of ${ALL_INJURY_TYPES.join(", ")}` };
  if (typeof b.injury_date !== "string" || !ISO_DATE.test(b.injury_date)) {
    return { ok: false, error: "injury_date must be a date like 2026-12-11" };
  }
  if (b.injury_date > today) return { ok: false, error: "injury_date cannot be after today" };
  const notes = typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 500) : null;
  return { ok: true, value: { injuryDate: b.injury_date, type: b.type, notes } };
}

/** Pure: the guidance for an injury on a day. */
export function injuryGuidance(
  injury: InjuryRecord,
  today: string,
  weightKg: number | null,
  targetProteinG: number | null,
): InjuryGuidance {
  const w = weightKg !== null && weightKg > 0 ? weightKg : null;
  const preInjury = w !== null && targetProteinG !== null && targetProteinG > 0 ? targetProteinG / w : 0;
  const perKg = injuryProteinGPerKg(injury.type, { preInjuryGPerKg: preInjury });
  return {
    injury,
    phase: classifyInjuryPhase(utc(injury.injuryDate), utc(today)),
    daysSince: Math.round((utc(today).getTime() - utc(injury.injuryDate).getTime()) / 86400000),
    proteinGPerKg: Math.round(perKg * 10) / 10,
    proteinG: w === null ? null : Math.round(perKg * w),
    module: getInjuryModule(injury.type),
  };
}

/** The open injury on or before `today`, newest first, or null. */
async function openInjury(sql: QueryFn, today: string): Promise<InjuryRecord | null> {
  const rows = (await orEmptyIfMissing(
    "nutrition/injury",
    sql`
      SELECT id, injury_date::text AS injury_date, type, notes
      FROM injury_log
      WHERE recovered_on IS NULL AND injury_date <= ${today}::date
      ORDER BY injury_date DESC, id DESC
      LIMIT 1
    `,
    [],
  )) as Record<string, unknown>[];
  const r = rows[0];
  if (!r || !isInjuryType(r.type)) return null;
  return { id: Number(r.id), injuryDate: String(r.injury_date), type: r.type, notes: r.notes === null ? null : String(r.notes) };
}

export async function readInjuryState(sql: QueryFn, today: string): Promise<InjuryState> {
  const [modes, injury, weighIn, dayRows] = await Promise.all([
    readModes(sql),
    openInjury(sql, today),
    latestWeighIn(sql, today, "injury"),
    sql`SELECT target_protein FROM nutrition_day WHERE date = ${today}::date`,
  ]);
  const target = (dayRows as Record<string, unknown>[])[0]?.target_protein;
  const targetProteinG = target === null || target === undefined || !Number.isFinite(Number(target)) ? null : Number(target);
  return {
    mode: modeOn(modes.profileMode, modes.log, today),
    active: injury ? injuryGuidance(injury, today, weighIn ? weighIn.weightKg : null, targetProteinG) : null,
  };
}

/** Logs an injury. An injury still open is marked recovered on the new one's date, or on its own if later. */
export async function logInjury(
  sql: QueryFn,
  input: { injuryDate: string; type: InjuryType; notes: string | null },
): Promise<number> {
  await sql`
    UPDATE injury_log SET recovered_on = GREATEST(injury_date, ${input.injuryDate}::date)
    WHERE recovered_on IS NULL
  `;
  const rows = (await sql`
    INSERT INTO injury_log (injury_date, type, notes)
    VALUES (${input.injuryDate}::date, ${input.type}, ${input.notes})
    RETURNING id
  `) as Record<string, unknown>[];
  return Number(rows[0].id);
}

/** Marks the open injury recovered on `today`. The number of injuries it closed. */
export async function recoverInjury(sql: QueryFn, today: string): Promise<number> {
  const rows = (await sql`
    UPDATE injury_log SET recovered_on = GREATEST(injury_date, ${today}::date)
    WHERE recovered_on IS NULL
    RETURNING id
  `) as unknown[];
  return rows.length;
}
