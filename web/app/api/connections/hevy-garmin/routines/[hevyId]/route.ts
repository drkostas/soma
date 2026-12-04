import { NextRequest, NextResponse } from "next/server";
import { DBTokenStore, GarminAuth } from "garmin-auth";
import { getDb } from "@/lib/db";
import { SYNC_BUSY_MESSAGE, withGarminSyncLock } from "@/lib/sync-lock";
import { parseRoutineAction, routineAction } from "@/lib/hevy-routines-garmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * One action on one Hevy routine as a Garmin planned workout (#1280). `sync` sends the routine as
 * it is in Hevy now, `schedule` books it on a `date` or on a weekly series (`weekday`,
 * `start_date`, `weeks`), `unschedule` takes it off a `date`, and `remove` deletes its workout on
 * Garmin with every day it is booked on.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ hevyId: string }> }) {
  const { hevyId } = await params;
  const parsed = parseRoutineAction(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return NextResponse.json({ error: "DATABASE_URL not set" }, { status: 500 });
  const sql = getDb();
  try {
    // Every action writes the routine's workout or its days on Garmin, so it takes the sync lock (#1281).
    const run = await withGarminSyncLock(sql, () =>
      routineAction(sql, hevyId, parsed, {
        client: () => new GarminAuth({ store: new DBTokenStore(databaseUrl) }).client(),
      }),
    );
    if (!run.ran) return NextResponse.json({ error: SYNC_BUSY_MESSAGE }, { status: 409 });
    const out = run.value;
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ hevyId, message: out.message, ...(out.results ? { results: out.results } : {}) });
  } catch (err) {
    console.error("Error changing a Hevy routine on Garmin:", err);
    return NextResponse.json({ error: `Garmin did not answer. ${(err as Error).message}` }, { status: 502 });
  }
}
