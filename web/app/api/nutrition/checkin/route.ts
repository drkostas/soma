import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { parseCheckinInput, readCheckinDay, saveCheckin } from "@/lib/checkin";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The morning check-in (#1291, lib/checkin). GET `?date` (today when left out) gives the day's
 * answers and readiness score, its alert against the last 28 check-ins, the week's training strain,
 * the night's sleep score and whether the screening is due. POST `{ fatigue, sleep, stress,
 * soreness, rpe?, date? }` saves the morning's answers (1 best to 7 worst) and the day before's
 * effort (0 to 10). Nothing changes a target.
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("date");
  if (raw !== null && !ISO_DATE.test(raw)) {
    return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  }
  return NextResponse.json(await readCheckinDay(getDb(), raw ?? (await todayForRequest())));
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = parseCheckinInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const today = await todayForRequest();
  const date = typeof body?.date === "string" && ISO_DATE.test(body.date) ? body.date : today;
  if (date > today) return NextResponse.json({ error: "date cannot be after today" }, { status: 400 });
  const sql = getDb();
  await saveCheckin(sql, date, parsed.value.answers, parsed.value.rpe);
  return NextResponse.json(await readCheckinDay(sql, date), { status: 201 });
}
