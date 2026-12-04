import { NextRequest, NextResponse } from "next/server";
import { DBTokenStore, GarminAuth } from "garmin-auth";
import { getDb } from "@/lib/db";
import { SYNC_BUSY_MESSAGE, withGarminSyncLock } from "@/lib/sync-lock";
import { listRoutines, syncEveryRoutine } from "@/lib/hevy-routines-garmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The user's Hevy routines and where each stands on Garmin as a planned workout (#1280), with the
 * days it is booked on. Routines are read from Hevy each time. When Hevy cannot be read, the list
 * is soma's stored copy and says why.
 */
export async function GET() {
  const sql = getDb();
  try {
    const out = await listRoutines(sql);
    return NextResponse.json({ routines: out.rows, live: out.live, error: out.error, today: out.today });
  } catch (err) {
    console.error("Error reading the Hevy routines for Garmin:", err);
    return NextResponse.json({ error: "Failed to read the routines" }, { status: 500 });
  }
}

/** `{ "action": "sync_all" }` sends every routine that changed to Garmin. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "sync_all") return NextResponse.json({ error: "action must be sync_all" }, { status: 400 });
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return NextResponse.json({ error: "DATABASE_URL not set" }, { status: 500 });
  const sql = getDb();
  try {
    // Routines become Garmin workouts, so sending them takes the sync lock (#1281).
    const run = await withGarminSyncLock(sql, () =>
      syncEveryRoutine(sql, { client: () => new GarminAuth({ store: new DBTokenStore(databaseUrl) }).client() }),
    );
    if (!run.ran) return NextResponse.json({ error: SYNC_BUSY_MESSAGE }, { status: 409 });
    const out = run.value;
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ message: out.message, results: out.results });
  } catch (err) {
    console.error("Error sending the Hevy routines to Garmin:", err);
    return NextResponse.json({ error: `Garmin did not answer. ${(err as Error).message}` }, { status: 502 });
  }
}
