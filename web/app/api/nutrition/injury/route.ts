import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { logInjury, parseInjuryInput, readInjuryState, recoverInjury } from "@/lib/injury";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/**
 * Injury nutrition (#1290, lib/injury). GET gives the diet mode and the open injury's guidance
 * (phase, protein per kg, supplements), POST logs an injury `{ type, injury_date, notes? }` and
 * marks any open one recovered, DELETE marks the open one recovered today. Guidance only, the day's
 * targets are not changed.
 */
export async function GET() {
  return NextResponse.json(await readInjuryState(getDb(), await todayForRequest()));
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "the body must be JSON" }, { status: 400 });
  }
  const today = await todayForRequest();
  const parsed = parseInjuryInput(body, today);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const id = await logInjury(getDb(), parsed.value);
  return NextResponse.json({ id }, { status: 201 });
}

export async function DELETE() {
  const closed = await recoverInjury(getDb(), await todayForRequest());
  return NextResponse.json({ recovered: closed }, { status: closed ? 200 : 404 });
}
