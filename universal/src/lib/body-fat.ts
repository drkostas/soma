/**
 * The body fat and water card's words (#1344), the app's side of web/components/body-fat-card.tsx.
 * Both read and write /api/nutrition/body-fat. Where the day's body fat comes from (a measurement
 * moved to the day's weight by Forbes's rule, or the profile's estimate) and the water in the weight
 * are worked out on the server, so this file only turns the answer into sentences. A scale's own
 * body-fat readings are never used.
 */
import { dayMonthYear } from "./card-words";

export type BodyFatMethod = "navy" | "dexa" | "caliper" | "bia";

export interface Composition {
  weightKg: number;
  weighedOn: string;
  bodyFatPct: number | null;
  bodyFatSource: "measured" | "profile" | null;
  ffmKg: number | null;
  measurement: {
    measuredOn: string;
    method: string;
    bodyFatPct: number;
    usedBodyFatPct: number;
    weightKg: number;
    weeksSince: number;
    fatSigmaKg: number;
  } | null;
}

export interface WaterWeight {
  creatine: { doseG: number; startDate: string | null; waterKg: number } | null;
  carbs: {
    yesterdayCarbsG: number;
    usualCarbsG: number;
    usualDays: number;
    carbDeltaG: number;
    glycogenKg: number;
    refeedOn: string | null;
    refeedKg: number;
    lowKg: number;
    highKg: number;
  } | null;
}

export interface Measurement {
  id: number;
  measuredOn: string;
  method: string;
  bodyFatPct: number;
  weightKg: number;
  notes: string | null;
}

export interface BodyFatAnswer {
  composition: Composition | null;
  water: WaterWeight | null;
  measurements: Measurement[];
}

export const METHODS: BodyFatMethod[] = ["navy", "dexa", "caliper", "bia"];

export const METHOD_NAME: Record<string, string> = {
  navy: "Tape measure",
  dexa: "DEXA scan",
  caliper: "Skinfold calipers",
  bia: "Clinic scan (bioimpedance)",
  nhanes: "Formula estimate",
};

export const NAVY_NOTE = "The body fat is worked out from these and the height and sex in the profile (the US Navy formula).";

function methodName(m: string): string {
  return METHOD_NAME[m] ?? m;
}

/** "21.5%, fat-free mass 63.2 kg", or null without a body fat. */
export function nowText(c: Composition | null): string | null {
  if (!c || c.bodyFatPct === null) return null;
  return `${c.bodyFatPct}%${c.ffmKg !== null ? `, fat-free mass ${c.ffmKg} kg` : ""}`;
}

/** Where the body fat comes from, in one paragraph. */
export function sourceText(c: Composition): string {
  if (c.bodyFatPct === null) return "No body fat yet. Add a measurement, or set an estimate in the profile.";
  if (c.bodyFatSource === "profile" || !c.measurement) {
    return `${c.bodyFatPct}% is the profile's estimate, held at every weight. A measurement replaces it, and from then on the body fat follows the weight.`;
  }
  const m = c.measurement;
  const clinic =
    m.usedBodyFatPct !== m.bodyFatPct
      ? `A clinic scan counts the water creatine holds in the muscles as lean mass, so its ${m.bodyFatPct}% is taken as ${m.usedBodyFatPct}%. `
      : "";
  const old = m.weeksSince > 12 ? `, wider because the measurement is ${Math.round(m.weeksSince)} weeks old` : "";
  return (
    `${clinic}Measured ${m.usedBodyFatPct}% by ${methodName(m.method)} on ${dayMonthYear(m.measuredOn)} at ${m.weightKg} kg. ` +
    `At ${c.weightKg} kg, Forbes's rule splits the change into fat and fat-free mass, so the body fat is now ${c.bodyFatPct}%. ` +
    `The fat mass is known to about ${m.fatSigmaKg} kg${old}.`
  );
}

/** The water in the weight from creatine and from the carbohydrate eaten. */
export function waterLines(w: WaterWeight, weightKg: number): string[] {
  const lines: string[] = [];
  if (w.creatine && w.creatine.waterKg > 0) {
    lines.push(
      `About ${w.creatine.waterKg.toFixed(1)} kg of the ${weightKg} kg is water that creatine (${w.creatine.doseG} g a day) holds in the muscles. It is lean mass, not fat.`,
    );
  }
  const c = w.carbs;
  if (c) {
    const dir = c.carbDeltaG >= 0 ? "more" : "less";
    let line = `Yesterday you ate ${c.yesterdayCarbsG} g of carbohydrate, ${Math.abs(c.carbDeltaG)} g ${dir} than your usual ${c.usualCarbsG} g. The body stores water with it, so the scale reads about ${Math.abs(c.glycogenKg).toFixed(1)} kg ${c.glycogenKg >= 0 ? "higher" : "lower"} than it otherwise would`;
    if (c.refeedOn && c.refeedKg >= 0.05) line += `, and the refeed on ${dayMonthYear(c.refeedOn)} adds about ${c.refeedKg.toFixed(1)} kg`;
    lines.push(`${line}. Water this size can move the scale either way, so read this weigh-in as ${c.lowKg} to ${c.highKg} kg.`);
  }
  return lines;
}

/** One saved measurement, after its date. */
export function measurementText(m: Measurement): string {
  return `${m.bodyFatPct}% by ${methodName(m.method)} at ${m.weightKg} kg`;
}

export interface MeasurementForm {
  measured_on: string;
  body_fat_pct: string;
  neck_cm: string;
  waist_cm: string;
  hip_cm: string;
  weight_kg: string;
  notes: string;
}

export function emptyForm(today: string): MeasurementForm {
  return { measured_on: today, body_fat_pct: "", neck_cm: "", waist_cm: "", hip_cm: "", weight_kg: "", notes: "" };
}

/** The POST body the web card sends: a tape measurement's three girths, or any other's percentage. */
export function measurementBody(method: BodyFatMethod, form: MeasurementForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    measured_on: form.measured_on.trim(),
    method,
    notes: form.notes.trim() || null,
    weight_kg: form.weight_kg.trim() || null,
  };
  if (method === "navy") Object.assign(body, { neck_cm: form.neck_cm.trim(), waist_cm: form.waist_cm.trim(), hip_cm: form.hip_cm.trim() || null });
  else body.body_fat_pct = form.body_fat_pct.trim();
  return body;
}
