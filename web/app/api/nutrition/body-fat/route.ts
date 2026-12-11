import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { bodyCompositionOn, parseMeasurementInput, profileCreatine, recordMeasurement } from "@/lib/body-composition";
import { readNutritionDaysBetween } from "@/lib/adaptive-tdee";
import { dayBack } from "@/lib/calendar-days";
import { carbWater, creatineWater } from "@/lib/water-weight";
import { orEmptyIfMissing } from "@/lib/missing-relation";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/**
 * Body-fat measurements (#1291, lib/body-composition). GET gives today's body composition (from
 * the newest measurement by Forbes's rule, or the profile's estimate), the last 10 measurements,
 * and the water in the weight from creatine and carbohydrate (lib/water-weight). POST `{ measured_on, method, body_fat_pct? | neck_cm, waist_cm, hip_cm?,
 * weight_kg?, notes? }` adds one; a tape measurement ("navy") is worked out from the profile's
 * height and sex. DELETE `?id` removes one entered by mistake.
 */
export async function GET() {
  const sql = getDb();
  const today = await todayForRequest();
  const [composition, rows, profile, days] = await Promise.all([
    bodyCompositionOn(sql, today, "nutrition/body-fat"),
    orEmptyIfMissing(
      "nutrition/body-fat",
      sql`
        SELECT id, measured_on::text AS measured_on, method, body_fat_pct, weight_kg, neck_cm, waist_cm, hip_cm, notes
        FROM body_fat_measurement ORDER BY measured_on DESC, id DESC LIMIT 10
      `,
      [],
    ),
    sql`SELECT creatine_dose_g, creatine_start_date::text AS creatine_start_date FROM nutrition_profile WHERE id = 1`,
    orEmptyIfMissing("nutrition/body-fat", readNutritionDaysBetween(sql, dayBack(today, 15), dayBack(today, 1)), []),
  ]);
  const creatine = profileCreatine((profile as Record<string, unknown>[])[0]);
  const water = composition
    ? {
        creatine: creatine ? creatineWater(composition.ffmKg, creatine.doseG, creatine.startDate, today) : null,
        carbs: carbWater(
          days.map((d) => ({
            date: String(d.date),
            status: d.status,
            closedBy: d.closed_by,
            coverage: d.coverage === null ? null : Number(d.coverage),
            carbsG: d.actual_carbs === null ? null : Number(d.actual_carbs),
            isRefeed: d.is_refeed === true,
          })),
          today,
          composition.weightKg,
        ),
      }
    : null;
  return NextResponse.json({
    composition,
    water,
    measurements: (rows as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id),
      measuredOn: String(r.measured_on),
      method: String(r.method),
      bodyFatPct: Number(r.body_fat_pct),
      weightKg: Number(r.weight_kg),
      notes: r.notes === null ? null : String(r.notes),
    })),
  });
}

export async function POST(req: NextRequest) {
  const sql = getDb();
  const today = await todayForRequest();
  const profile = (await sql`SELECT height_cm, sex FROM nutrition_profile WHERE id = 1`)[0] as Record<string, unknown> | undefined;
  const sex = profile?.sex === "male" || profile?.sex === "female" ? profile.sex : null;
  const heightCm = profile?.height_cm === null || profile?.height_cm === undefined ? null : Number(profile.height_cm);
  const parsed = parseMeasurementInput(await req.json().catch(() => null), today, { heightCm, sex });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const saved = await recordMeasurement(sql, parsed.value);
  if ("error" in saved) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ id: saved.id, bodyFatPct: parsed.value.bodyFatPct }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "id must be a measurement id" }, { status: 400 });
  const rows = (await getDb()`DELETE FROM body_fat_measurement WHERE id = ${id} RETURNING id`) as unknown[];
  return NextResponse.json({ deleted: rows.length > 0 }, { status: rows.length ? 200 : 404 });
}
