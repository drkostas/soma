import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { deleteWater, logWater, parseWaterInput, readHydrationDay } from "@/lib/hydration";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day's water and sodium (#1290, lib/hydration). GET `?date=YYYY-MM-DD` (today when left out)
 * gives the day's drinks, its effective water against the water target, and the sodium target from
 * Garmin's sweat figure. POST logs one drink (water, coffee or tea, with any sodium added to it) on
 * `date` or today, and DELETE `?id=N` removes one.
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("date");
  if (raw !== null && !ISO_DATE.test(raw)) {
    return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  }
  const date = raw ?? (await todayForRequest());
  return NextResponse.json(await readHydrationDay(getDb(), date));
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "the body must be JSON" }, { status: 400 });
  }
  const parsed = parseWaterInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const rawDate = (body as Record<string, unknown>).date;
  if (rawDate !== undefined && (typeof rawDate !== "string" || !ISO_DATE.test(rawDate))) {
    return NextResponse.json({ error: "date must be a date like 2026-12-11" }, { status: 400 });
  }
  const date = typeof rawDate === "string" ? rawDate : await todayForRequest();
  const entry = await logWater(getDb(), date, parsed.value);
  return NextResponse.json({ entry }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "id must be a positive whole number" }, { status: 400 });
  }
  const deleted = await deleteWater(getDb(), id);
  return NextResponse.json({ deleted }, { status: deleted ? 200 : 404 });
}
