import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isPlannedDate } from "@/lib/planned-meal";
import { logAgain, readRecentMeals } from "@/lib/recent-meals";
import { todayForRequest } from "@/lib/request-tz";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The meals eaten in the last two weeks, per slot (#1293, lib/recent-meals): `{ slots: { lunch: [...] } }`. */
export async function GET() {
  return NextResponse.json({ slots: await readRecentMeals(getDb(), await todayForRequest()) });
}

/** Log one of them again. POST `{ id, date, meal_slot }` answers the new row's `{ id }`. */
export async function POST(req: NextRequest) {
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(b.id)) return NextResponse.json({ error: "id must be a logged meal's id" }, { status: 400 });
  if (typeof b.date !== "string" || !ISO_DATE.test(b.date)) return NextResponse.json({ error: "date must be a date like 2026-12-23" }, { status: 400 });
  if (typeof b.meal_slot !== "string" || !b.meal_slot) return NextResponse.json({ error: "meal_slot is required" }, { status: 400 });
  const id = await logAgain(getDb(), b.id as number, b.date, b.meal_slot, isPlannedDate(b.date, await todayForRequest()));
  if (id === null) return NextResponse.json({ error: "there is no such meal" }, { status: 404 });
  return NextResponse.json({ id }, { status: 201 });
}
