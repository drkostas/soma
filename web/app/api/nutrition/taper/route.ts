import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { readTaperGuidance } from "@/lib/taper-guidance";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/**
 * Race-taper guidance (#1290, lib/taper-guidance). GET `?date=YYYY-MM-DD` (today when left out)
 * gives `{ taper }`, null on a day that is not within two weeks before the current plan's race or
 * the week after it. Guidance only, the day's targets are not changed.
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("date");
  if (raw !== null && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  }
  const date = raw ?? (await todayForRequest());
  return NextResponse.json({ taper: await readTaperGuidance(getDb(), date) });
}
