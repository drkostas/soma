/**
 * Body weight, body fat and fat-free mass on a day (#1289).
 *
 * The body fat is the profile's estimate (`nutrition_profile.estimated_bf_pct`), the value the user
 * entered. Readings that a scale sends with its weigh-ins are not used: a scale that measures body
 * fat with a small current through the feet can read several points off, and in the data that
 * prompted this rule the scale and the profile disagreed by eleven points. The fat-free mass is
 * derived each day from the latest plausible weigh-in at that body fat, never stored, so the energy
 * floor and the body-fat tier follow the weight.
 */
import type { QueryFn } from "@/lib/db";
import { latestWeighIn } from "@/lib/weigh-ins";

export interface BodyComposition {
  weightKg: number;
  /** The date of the weigh-in the weight comes from. */
  weighedOn: string;
  bodyFatPct: number | null;
  /** Where the body fat comes from: the profile's estimate, or nowhere. */
  bodyFatSource: "profile" | null;
  ffmKg: number | null;
}

/** The composition from the latest weigh-in and the profile's body fat. Pure. */
export function composition(
  weighIn: { date: string; weightKg: number } | null,
  profileBodyFatPct: number | null,
): BodyComposition | null {
  if (!weighIn || !(weighIn.weightKg > 0)) return null;
  const bodyFatPct = profileBodyFatPct !== null && profileBodyFatPct > 0 && profileBodyFatPct < 70 ? profileBodyFatPct : null;
  return {
    weightKg: weighIn.weightKg,
    weighedOn: weighIn.date,
    bodyFatPct,
    bodyFatSource: bodyFatPct === null ? null : "profile",
    ffmKg: bodyFatPct === null ? null : Math.round(weighIn.weightKg * (1 - bodyFatPct / 100) * 10) / 10,
  };
}

/** The composition on `onOrBefore`: the latest plausible weigh-in then, and the profile's body fat. */
export async function bodyCompositionOn(sql: QueryFn, onOrBefore: string, where: string): Promise<BodyComposition | null> {
  const [weighIn, profile] = await Promise.all([
    latestWeighIn(sql, onOrBefore, where),
    sql`SELECT estimated_bf_pct FROM nutrition_profile WHERE id = 1`,
  ]);
  const p = profile[0]?.estimated_bf_pct;
  return composition(weighIn, p === null || p === undefined ? null : Number(p));
}
