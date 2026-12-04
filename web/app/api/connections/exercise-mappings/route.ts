import { NextRequest, NextResponse } from "next/server";
import { EXERCISE_CATEGORY_OPTIONS, type WorkoutExercises } from "hevy2garmin";
import { getDb } from "@/lib/db";
import { loadCustomMappings } from "@/lib/garmin-upload-settings";
import { exerciseMappingOverview, parseMappingInput } from "@/lib/exercise-mappings";

export const dynamic = "force-dynamic";

/**
 * The user's exercise mappings (#1278). GET lists every exercise in the stored workouts with the
 * Garmin category it reaches Garmin as, the ones that would reach it as Unknown, and the category
 * list to pick from. PUT saves one mapping, DELETE removes one. Uploads and merges read the same
 * `custom_mappings` table on the next run.
 */
export async function GET() {
  const sql = getDb();
  try {
    const rows = await sql`
      SELECT raw_json->'exercises' AS exercises FROM hevy_raw_data WHERE endpoint_name = 'workout'`;
    const workouts: WorkoutExercises[] = rows.map((r) => ({ exercises: r.exercises }));
    const custom = await loadCustomMappings(sql);
    return NextResponse.json({
      ...exerciseMappingOverview(workouts, custom),
      workouts: workouts.length,
      categories: EXERCISE_CATEGORY_OPTIONS,
    });
  } catch (err) {
    console.error("Error reading exercise mappings:", err);
    return NextResponse.json({ error: "Failed to read the exercise mappings" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const sql = getDb();
  const parsed = parseMappingInput(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    await sql`
      INSERT INTO custom_mappings (hevy_name, category, subcategory)
      VALUES (${parsed.name}, ${parsed.category}, ${parsed.subcategory})
      ON CONFLICT (hevy_name) DO UPDATE SET category = EXCLUDED.category, subcategory = EXCLUDED.subcategory`;
    return NextResponse.json({ saved: parsed });
  } catch (err) {
    console.error("Error saving an exercise mapping:", err);
    return NextResponse.json({ error: "Failed to save the mapping" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const sql = getDb();
  const name = req.nextUrl.searchParams.get("name")?.trim() ?? "";
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  try {
    const rows = await sql`DELETE FROM custom_mappings WHERE hevy_name = ${name} RETURNING hevy_name`;
    if (rows.length === 0) return NextResponse.json({ error: "No mapping with that name" }, { status: 404 });
    return NextResponse.json({ deleted: name });
  } catch (err) {
    console.error("Error removing an exercise mapping:", err);
    return NextResponse.json({ error: "Failed to remove the mapping" }, { status: 500 });
  }
}
