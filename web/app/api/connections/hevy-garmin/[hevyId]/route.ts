import { NextRequest, NextResponse } from "next/server";
import { DBTokenStore, GarminAuth } from "garmin-auth";
import { getDb } from "@/lib/db";
import { getGarminSyncSettings } from "@/lib/gym-watch";
import { applyQueueAction, parseActivityId, type LedgerAction, type QueueAction } from "@/lib/hevy-garmin-queue";
import { reconcileWorkout, resendWorkout } from "@/lib/hevy-garmin-remote";
import { SYNC_BUSY_MESSAGE, withGarminSyncLock } from "@/lib/sync-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const ACTIONS: readonly QueueAction[] = ["skip", "mark", "requeue", "resend", "reconcile"];

/**
 * One action on one Hevy workout's way to Garmin (#1279). `skip` never uploads it, `mark` records
 * that it is on Garmin already (as `activity_id` when one is given), and `requeue` puts a skipped,
 * marked or refused workout back for the next sync. `resend` sends a workout soma put on Garmin
 * again into the same activity, and `reconcile` looks on Garmin for a refused workout's activity.
 * Each writes a new ledger row; only the last two reach Garmin.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ hevyId: string }> }) {
  const { hevyId } = await params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; activity_id?: unknown } | null;
  const action = body?.action;
  if (typeof action !== "string" || !ACTIONS.includes(action as QueueAction)) {
    return NextResponse.json({ error: "action must be skip, mark, requeue, resend or reconcile" }, { status: 400 });
  }
  const parsed = parseActivityId(body?.activity_id);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (parsed.id && action !== "mark") {
    return NextResponse.json({ error: "activity_id goes only with mark" }, { status: 400 });
  }
  const sql = getDb();
  try {
    const settings = await getGarminSyncSettings(sql);
    const ctx = { startDate: settings.startDate, graceMinutes: settings.graceMinutes, now: new Date() };
    let result;
    if (action === "resend" || action === "reconcile") {
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) return NextResponse.json({ error: "DATABASE_URL not set" }, { status: 500 });
      const deps = { client: () => new GarminAuth({ store: new DBTokenStore(databaseUrl) }).client(), settings };
      // These reach Garmin, so they take the sync lock (#1281); the others only write the ledger.
      const run = await withGarminSyncLock(sql, () =>
        action === "resend" ? resendWorkout(sql, hevyId, ctx, deps) : reconcileWorkout(sql, hevyId, ctx, deps),
      );
      if (!run.ran) return NextResponse.json({ error: SYNC_BUSY_MESSAGE }, { status: 409 });
      result = run.value;
    } else {
      result = await applyQueueAction(sql, hevyId, action as LedgerAction, parsed.id, ctx);
    }
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ hevyId, state: result.state, ...(result.message ? { message: result.message } : {}) });
  } catch (err) {
    console.error("Error changing a Hevy workout's Garmin state:", err);
    const garmin = action === "resend" || action === "reconcile";
    return NextResponse.json(
      { error: garmin ? `Garmin did not answer. ${(err as Error).message}` : "Failed to change the workout" },
      { status: garmin ? 502 : 500 },
    );
  }
}
