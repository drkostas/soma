import { NextRequest, NextResponse } from "next/server";
import { mealLogCsv, type MealLogRow } from "macro-engine-core";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The meal log as CSV (#1293), to keep or hand to a dietitian, from macro-engine-core's mealLogCsv.
 * GET `?from&to` (both optional, both included) limits it to those dates. The date is read as text
 * so it is the calendar day the meal was logged for, whatever the server's zone. A meal logged for a
 * day after the person's today is a plan, not a record (soma#873), so it is left out.
 */
export async function GET(req: NextRequest) {
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  for (const v of [from, to]) {
    if (v !== null && !ISO_DATE.test(v)) return NextResponse.json({ error: "from and to must be dates like 2026-12-11" }, { status: 400 });
  }
  const sql = getDb();
  const today = await todayForRequest();
  const rows = (await sql`
    SELECT date::text AS date, meal_slot, source, calories, protein, carbs, fat, fiber, notes, weigh_method,
           logged_at, items
    FROM meal_log
    WHERE (${from}::date IS NULL OR date >= ${from}::date) AND (${to}::date IS NULL OR date <= ${to}::date)
      AND date <= ${today}::date
    ORDER BY date DESC, logged_at DESC
  `) as unknown as MealLogRow[];
  const name = `soma-meals-${from ?? "start"}-to-${to ?? "now"}.csv`;
  return new NextResponse(mealLogCsv(rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
  });
}
