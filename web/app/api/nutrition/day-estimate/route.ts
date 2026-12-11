import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { deleteDayEstimate, parseDayEstimate, readDayEstimates, saveDayEstimate } from "@/lib/day-estimate";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The person's own estimate of a day they did not log (#1293, lib/day-estimate). GET `?date` gives
 * `{ date, kcal }` (kcal null when there is none). POST `{ date, kcal, note? }` sets it, and DELETE
 * `?date` removes it. A logged day keeps what was logged whatever is set here.
 */
export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") ?? (await todayForRequest());
  if (!ISO_DATE.test(date)) return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  const kcal = (await readDayEstimates(getDb(), date, date)).get(date) ?? null;
  return NextResponse.json({ date, kcal });
}

export async function POST(req: NextRequest) {
  const parsed = parseDayEstimate(await req.json().catch(() => null), await todayForRequest());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  await saveDayEstimate(getDb(), parsed.value);
  return NextResponse.json({ date: parsed.value.date, kcal: parsed.value.kcal }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!ISO_DATE.test(date)) return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  const deleted = await deleteDayEstimate(getDb(), date);
  return NextResponse.json({ deleted }, { status: deleted ? 200 : 404 });
}
