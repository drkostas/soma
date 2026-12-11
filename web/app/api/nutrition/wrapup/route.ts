import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { weekReview } from "@/lib/reviews";

/**
 * The weekly wrap-up (#1292): GET `?end=YYYY-MM-DD` grades the 7 days ending on that date (today
 * when left out) with macro-engine-core's computeWeeklyWrapup. Only days a person logged count
 * toward the grade and the averages (lib/reviews), so a week with nothing logged has no grade to
 * give rather than an F.
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("end");
  if (raw !== null && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return NextResponse.json({ error: "end must be a date like 2026-12-11" }, { status: 400 });
  }
  const end = raw ?? (await todayForRequest());
  return NextResponse.json(await weekReview(getDb(), end));
}
