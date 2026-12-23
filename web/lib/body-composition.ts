/**
 * Body weight, body fat and fat-free mass on a day (#1289, #1291).
 *
 * Two sources, in order.
 *
 * 1. A body-fat measurement the person entered (a tape measure, DEXA, a clinic's scan, calipers),
 *    the newest one on or before the day. It is an anchor, the body fat at the weight it was
 *    measured at, and the day's weight is split into fat and fat-free mass from there by Forbes's
 *    rule (macro-engine-core's `bodyCompFromAnchor`), so losing weight from 24% loses mostly fat
 *    and the body fat falls with it.
 * 2. Without a measurement, the profile's estimate (`nutrition_profile.estimated_bf_pct`), held
 *    fixed while the weight moves, as before.
 *
 * Readings that a scale sends with its weigh-ins are not used unless the person enters one as a
 * measurement: a scale that measures body fat with a small current through the feet can read several
 * points off, and in the data that prompted this rule the scale and the profile disagreed by eleven
 * points. Nothing derived here is stored, so the energy floor and the body-fat tier follow the weight.
 */
import { ALL_METHODS, biaCreatineCorrection, bodyCompFromAnchor, effectiveSigmaKg, navyTapeBfPct, type Method } from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { orEmptyIfMissing } from "@/lib/missing-relation";
import { latestWeighIn } from "@/lib/weigh-ins";
import { creatineWater } from "@/lib/water-weight";

export interface BodyFatMeasurement {
  measuredOn: string;
  method: Method;
  bodyFatPct: number;
  weightKg: number;
}

export interface BodyComposition {
  weightKg: number;
  /** The date of the weigh-in the weight comes from. */
  weighedOn: string;
  bodyFatPct: number | null;
  /** Where the body fat comes from: a measurement, the profile's estimate, or nowhere. */
  bodyFatSource: "measured" | "profile" | null;
  ffmKg: number | null;
  /** The measurement it is anchored on, when there is one. */
  measurement: (BodyFatMeasurement & { weeksSince: number; fatSigmaKg: number; usedBodyFatPct: number }) | null;
}

/** The profile's creatine dose and start date, for the clinic-scan correction. */
export interface CreatineDose {
  doseG: number | null;
  startDate: string | null;
}

/**
 * The body fat a measurement stands for. A clinic scan (bioimpedance) measures the body's water and
 * counts the water creatine holds in the muscles as fat-free mass, so with creatine taken its body
 * fat reads low by that much; macro-engine-core's `biaCreatineCorrection` gives the fat-free mass to
 * take back. Every other method is used as measured. Pure.
 */
export function anchorBodyFatPct(m: BodyFatMeasurement, creatine: CreatineDose | null): number {
  if (m.method !== "bia" || !creatine) return m.bodyFatPct;
  const ffmKg = m.weightKg * (1 - m.bodyFatPct / 100);
  const water = creatineWater(ffmKg, creatine.doseG, creatine.startDate, m.measuredOn);
  if (!water) return m.bodyFatPct;
  const corrected = 100 * (1 - (ffmKg - biaCreatineCorrection(water.waterKg)) / m.weightKg);
  return Math.round(corrected * 10) / 10;
}

const MS_PER_WEEK = 7 * 86_400_000;

function utc(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
}

export function isMethod(v: unknown): v is Method {
  return typeof v === "string" && (ALL_METHODS as readonly string[]).includes(v);
}

/**
 * The composition from the latest weigh-in, and the measurement on or before it when there is
 * one, otherwise the profile's body fat. Pure.
 */
export function composition(
  weighIn: { date: string; weightKg: number } | null,
  profileBodyFatPct: number | null,
  measurement: BodyFatMeasurement | null = null,
  creatine: CreatineDose | null = null,
): BodyComposition | null {
  if (!weighIn || !(weighIn.weightKg > 0)) return null;
  if (measurement) {
    const usedBodyFatPct = anchorBodyFatPct(measurement, creatine);
    const est = bodyCompFromAnchor({ weightKg: measurement.weightKg, bodyFatPct: usedBodyFatPct }, weighIn.weightKg);
    const weeksSince = Math.max(0, (utc(weighIn.date) - utc(measurement.measuredOn)) / MS_PER_WEEK);
    return {
      weightKg: weighIn.weightKg,
      weighedOn: weighIn.date,
      bodyFatPct: est.bodyFatPct,
      bodyFatSource: "measured",
      ffmKg: Math.round(est.ffmKg * 10) / 10,
      measurement: {
        ...measurement,
        usedBodyFatPct,
        weeksSince: Math.round(weeksSince * 10) / 10,
        fatSigmaKg: Math.round(effectiveSigmaKg(measurement.method, weeksSince) * 10) / 10,
      },
    };
  }
  const bodyFatPct = profileBodyFatPct !== null && profileBodyFatPct > 0 && profileBodyFatPct < 70 ? profileBodyFatPct : null;
  return {
    weightKg: weighIn.weightKg,
    weighedOn: weighIn.date,
    bodyFatPct,
    bodyFatSource: bodyFatPct === null ? null : "profile",
    ffmKg: bodyFatPct === null ? null : Math.round(weighIn.weightKg * (1 - bodyFatPct / 100) * 10) / 10,
    measurement: null,
  };
}

/** The newest measurement on or before `onOrBefore`, or null. */
export async function latestMeasurement(sql: QueryFn, onOrBefore: string): Promise<BodyFatMeasurement | null> {
  const rows = (await orEmptyIfMissing(
    "body-composition",
    sql`
      SELECT measured_on::text AS measured_on, method, body_fat_pct, weight_kg
      FROM body_fat_measurement
      WHERE measured_on <= ${onOrBefore}::date
      ORDER BY measured_on DESC, id DESC
      LIMIT 1
    `,
    [],
  )) as Record<string, unknown>[];
  const r = rows[0];
  if (!r || !isMethod(r.method)) return null;
  return { measuredOn: String(r.measured_on), method: r.method, bodyFatPct: Number(r.body_fat_pct), weightKg: Number(r.weight_kg) };
}

/** The composition on `onOrBefore`: the latest plausible weigh-in then, and its body fat. */
export async function bodyCompositionOn(sql: QueryFn, onOrBefore: string, where: string): Promise<BodyComposition | null> {
  const [weighIn, profile, measurement] = await Promise.all([
    latestWeighIn(sql, onOrBefore, where),
    sql`SELECT estimated_bf_pct, creatine_dose_g, creatine_start_date::text AS creatine_start_date FROM nutrition_profile WHERE id = 1`,
    latestMeasurement(sql, onOrBefore),
  ]);
  const row = profile[0] as Record<string, unknown> | undefined;
  const p = row?.estimated_bf_pct;
  return composition(weighIn, p === null || p === undefined ? null : Number(p), measurement, profileCreatine(row));
}

/**
 * The creatine dose and start date in a nutrition_profile row, or null when no start date was
 * entered.
 *
 * `creatine_dose_g` has a default of 5, so every profile holds a dose, also of a person who takes
 * none. Only a start date shows that somebody entered it. Read without one, the default took two
 * points of lean mass off a scale's reading and told the person about water they do not hold.
 */
export function profileCreatine(row: Record<string, unknown> | undefined): CreatineDose | null {
  if (!row || typeof row.creatine_start_date !== "string") return null;
  const d = row.creatine_dose_g;
  return { doseG: d === null || d === undefined ? null : Number(d), startDate: row.creatine_start_date };
}

export interface MeasurementInput {
  measuredOn: string;
  method: Method;
  bodyFatPct: number;
  weightKg: number | null;
  neckCm: number | null;
  waistCm: number | null;
  hipCm: number | null;
  notes: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function optionalCm(v: unknown, name: string): number | null | string {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 300 ? Math.round(n * 10) / 10 : `${name} must be centimetres between 0 and 300`;
}

/**
 * Checks a measurement. A tape measurement ("navy") gives the neck and waist (and the hips for a
 * woman), and its body fat is worked out from them with the profile's height and sex; any other
 * method gives the body fat itself. The weight is optional: without it, the weigh-in on or before
 * the day is used.
 */
export function parseMeasurementInput(
  body: unknown,
  today: string,
  profile: { heightCm: number | null; sex: "male" | "female" | null },
): { ok: true; value: MeasurementInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.measured_on !== "string" || !ISO_DATE.test(b.measured_on)) {
    return { ok: false, error: "measured_on must be a date like 2026-12-11" };
  }
  if (b.measured_on > today) return { ok: false, error: "measured_on cannot be after today" };
  if (!isMethod(b.method)) return { ok: false, error: `method must be one of ${ALL_METHODS.join(", ")}` };
  const neckCm = optionalCm(b.neck_cm, "neck_cm");
  const waistCm = optionalCm(b.waist_cm, "waist_cm");
  const hipCm = optionalCm(b.hip_cm, "hip_cm");
  for (const v of [neckCm, waistCm, hipCm]) if (typeof v === "string") return { ok: false, error: v };
  let bodyFatPct: number;
  if (b.method === "navy") {
    if (neckCm === null || waistCm === null) return { ok: false, error: "a tape measurement needs neck_cm and waist_cm" };
    if (!profile.heightCm || !profile.sex) return { ok: false, error: "a tape measurement needs the height and sex in the nutrition profile" };
    try {
      bodyFatPct = navyTapeBfPct({ neckCm: neckCm as number, waistCm: waistCm as number, hipCm: hipCm as number | null, heightCm: profile.heightCm, sex: profile.sex });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } else {
    const n = Number(b.body_fat_pct);
    if (!(Number.isFinite(n) && n > 0 && n < 70)) return { ok: false, error: "body_fat_pct must be a percentage between 0 and 70" };
    bodyFatPct = n;
  }
  let weightKg: number | null = null;
  if (b.weight_kg !== undefined && b.weight_kg !== null && b.weight_kg !== "") {
    const w = Number(b.weight_kg);
    if (!(Number.isFinite(w) && w > 20 && w < 400)) return { ok: false, error: "weight_kg must be between 20 and 400" };
    weightKg = w;
  }
  const notes = typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 500) : null;
  return {
    ok: true,
    value: {
      measuredOn: b.measured_on,
      method: b.method,
      bodyFatPct: Math.round(bodyFatPct * 10) / 10,
      weightKg,
      neckCm: neckCm as number | null,
      waistCm: waistCm as number | null,
      hipCm: hipCm as number | null,
      notes,
    },
  };
}

/**
 * Saves a measurement. Without a typed weight, the latest plausible weigh-in on or before the day
 * is the anchor weight; with neither, nothing is saved and the reason is returned.
 */
export async function recordMeasurement(sql: QueryFn, m: MeasurementInput): Promise<{ id: number } | { error: string }> {
  let weightKg = m.weightKg;
  if (weightKg === null) {
    const w = await latestWeighIn(sql, m.measuredOn, "body-fat-measurement");
    if (!w) return { error: "there is no weigh-in on or before that day, so send weight_kg" };
    weightKg = w.weightKg;
  }
  const rows = (await sql`
    INSERT INTO body_fat_measurement (measured_on, method, body_fat_pct, weight_kg, neck_cm, waist_cm, hip_cm, notes)
    VALUES (${m.measuredOn}::date, ${m.method}, ${m.bodyFatPct}, ${weightKg}, ${m.neckCm}, ${m.waistCm}, ${m.hipCm}, ${m.notes})
    RETURNING id
  `) as Record<string, unknown>[];
  return { id: Number(rows[0].id) };
}
