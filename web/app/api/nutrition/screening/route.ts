import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { parseScreeningInput, saveScreening } from "@/lib/checkin";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/**
 * The monthly screening (#1291): POST `{ skipped: true }`, or the two PHQ-2 answers (0 to 3) and
 * the five SCOFF answers (yes or no). Either one counts as offered, so the next offer is 30 days
 * later. The scores come back for the card to show, with what a positive one means.
 */
export async function POST(req: NextRequest) {
  const parsed = parseScreeningInput(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  return NextResponse.json(await saveScreening(getDb(), await todayForRequest(), parsed.value), { status: 201 });
}
