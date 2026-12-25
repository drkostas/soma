/**
 * The nutrition profile's settings (#1375). macro-engine-core's `PROFILE_SETTINGS` says what each one
 * is and which values it takes, and `validateProfilePatch` checks a change; this module says which of
 * them soma reads, and stores them.
 *
 * Left out, because a value typed here would change nothing or be written over: `weight_kg` (the
 * newest weigh-in sets it), `step_goal` (Garmin's goal is copied over it on every sync), `age` (BMR
 * comes from Garmin), and `protein_g_per_kg` with `fat_g_per_kg` (the targets come from the tier and
 * the day's training).
 */
import { validateModeSetting, validateProfilePatch, type ProfileSettingKey, type ProfileValue } from "macro-engine-core";
import type { QueryFn } from "@/lib/db";

export const SOMA_SETTINGS = [
  "target_bf_pct",
  "target_date",
  "estimated_bf_pct",
  "daily_deficit",
  "tdee_estimate",
  "height_cm",
  "sex",
] as const satisfies readonly ProfileSettingKey[];

export type SomaSetting = (typeof SOMA_SETTINGS)[number];
export type ProfileValues = Record<SomaSetting, ProfileValue>;

/** The one setting that can be empty: without a goal date the plan uses the daily deficit alone. */
const CAN_BE_EMPTY: readonly string[] = ["target_date"];

/** The stored settings, or null when there is no profile yet. */
export async function readProfile(sql: QueryFn): Promise<ProfileValues | null> {
  const rows = (await sql`
    SELECT target_bf_pct, target_date::text AS target_date, estimated_bf_pct, daily_deficit, tdee_estimate, height_cm, sex
    FROM nutrition_profile WHERE id = 1`) as ProfileValues[];
  return rows[0] ?? null;
}

type Checked = { ok: true; values: Partial<ProfileValues> } | { ok: false; errors: Record<string, string> };

/** Checks a change: the package's ranges, no empty value but the goal date, and the cut's own limit on the deficit. */
export function checkProfilePatch(patch: unknown, today: string): Checked {
  const r = validateProfilePatch(patch, { allowed: SOMA_SETTINGS, today });
  if (!r.ok) return r;
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(r.values)) {
    if (value === null && !CAN_BE_EMPTY.includes(key)) errors[key] = "this one cannot be empty";
  }
  const deficit = r.values.daily_deficit;
  if (typeof deficit === "number") {
    const check = validateModeSetting("standard", deficit);
    if (!check.ok) errors.daily_deficit = check.reason ?? "this deficit is not allowed";
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: r.values };
}

/**
 * Stores checked values. A new body fat estimate changes the fat-free mass that is stored beside it.
 * A different goal, in its body fat or its date, begins on `today`, and the charts draw its line from
 * that day (#1455). Saving the same goal again leaves its first day alone.
 */
export async function saveProfile(sql: QueryFn, values: Partial<ProfileValues>, today: string): Promise<void> {
  const change = JSON.stringify(values);
  await sql`
    UPDATE nutrition_profile p SET
      target_bf_pct = n.target_bf_pct, target_date = n.target_date, estimated_bf_pct = n.estimated_bf_pct,
      daily_deficit = n.daily_deficit, tdee_estimate = n.tdee_estimate, height_cm = n.height_cm, sex = n.sex,
      estimated_ffm_kg = CASE WHEN ${change}::jsonb ? 'estimated_bf_pct' THEN p.weight_kg * (1 - n.estimated_bf_pct / 100) ELSE p.estimated_ffm_kg END,
      deficit_phase_start_date = CASE
        WHEN (n.target_bf_pct, n.target_date) IS DISTINCT FROM (cur.target_bf_pct, cur.target_date) THEN ${today}::date
        ELSE p.deficit_phase_start_date END,
      updated_at = now()
    FROM nutrition_profile cur, jsonb_populate_record(cur, ${change}::jsonb) n
    WHERE p.id = 1 AND cur.id = 1`;
}
