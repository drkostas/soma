import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isPlannedDate } from "@/lib/planned-meal";
import { todayForRequest } from "@/lib/request-tz";


/**
 * Copies one day's meals onto another. It answers the meals it replaced and the ids it added, so an
 * undo can put the day back (/api/nutrition/restore, #1375).
 */
export async function POST(req: NextRequest) {
  const sql = getDb();
  const { from_date, to_date } = (await req.json()) as {
    from_date: string;
    to_date: string;
  };

  if (!from_date || !to_date) {
    return NextResponse.json(
      { error: "from_date and to_date are required" },
      { status: 400 }
    );
  }

  // Ensure nutrition_day row exists for target date
  await sql`
    INSERT INTO nutrition_day (date)
    VALUES (${to_date})
    ON CONFLICT (date) DO NOTHING
  `;

  // Copy meals from source date
  const sourceMeals = await sql`
    SELECT meal_slot, source, preset_meal_id, portion_multiplier, items,
           calories, protein, carbs, fat, fiber, notes
    FROM meal_log
    WHERE date = ${from_date}
    ORDER BY logged_at
  `;

  if (sourceMeals.length === 0) {
    return NextResponse.json({ copied: 0, message: "No meals found for source date" });
  }

  // Clear existing meals on target date to prevent duplicates
  const replaced = await sql`DELETE FROM meal_log WHERE date = ${to_date} RETURNING to_jsonb(meal_log.*) AS row`;

  const added: number[] = [];
  for (const m of sourceMeals) {
    const rows = await sql`
      INSERT INTO meal_log (date, meal_slot, source, preset_meal_id, portion_multiplier,
                            items, calories, protein, carbs, fat, fiber, notes, planned)
      VALUES (
        ${to_date},
        ${m.meal_slot},
        ${m.source},
        ${m.preset_meal_id},
        ${m.portion_multiplier},
        ${m.items ? JSON.stringify(m.items) : null},
        ${m.calories},
        ${m.protein},
        ${m.carbs},
        ${m.fat},
        ${m.fiber},
        ${m.notes},
        ${isPlannedDate(to_date, await todayForRequest())}
      )
      RETURNING id
    `;
    added.push(rows[0].id);
  }

  return NextResponse.json({ copied: added.length, added, replaced: replaced.map((r) => r.row) });
}
