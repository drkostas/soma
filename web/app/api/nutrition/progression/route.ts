import { NextRequest, NextResponse } from "next/server";
import { ALLOWED_WINDOWS } from "macro-engine-core";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { progressionReview } from "@/lib/reviews";

/**
 * The multi-week summary (#1292): GET `?window=30|60|90` sums the last 30, 60 or 90 days (30 when
 * left out) with macro-engine-core's computeProgressionWindow, counting only the days a person
 * logged (lib/reviews).
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("window");
  const windowDays = raw === null ? 30 : Number(raw);
  if (!(ALLOWED_WINDOWS as readonly number[]).includes(windowDays)) {
    return NextResponse.json({ error: `window must be one of ${ALLOWED_WINDOWS.join(", ")}` }, { status: 400 });
  }
  return NextResponse.json(await progressionReview(getDb(), windowDays, await todayForRequest()));
}
