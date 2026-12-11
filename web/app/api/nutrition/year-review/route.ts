import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { yearReview } from "@/lib/reviews";

/**
 * The year review (#1292): GET `?year=2026` gives the year's totals, its best streak and each
 * month, with macro-engine-core's computeYearReview (the current year when left out). The current
 * year runs to today, and only the days a person logged count (lib/reviews).
 */
export async function GET(req: NextRequest) {
  const today = await todayForRequest();
  const raw = req.nextUrl.searchParams.get("year");
  const year = raw === null || raw === "" ? Number(today.slice(0, 4)) : Number(raw);
  if (!Number.isInteger(year) || year < 1970 || year > 9999) {
    return NextResponse.json({ error: "year must be a whole number from 1970 to 9999" }, { status: 400 });
  }
  return NextResponse.json(await yearReview(getDb(), year, today));
}
