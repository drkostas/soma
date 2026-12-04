import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGarminSyncSettings } from "@/lib/gym-watch";
import { applyQueueAction, parseActivityId, type QueueAction } from "@/lib/hevy-garmin-queue";

export const dynamic = "force-dynamic";

const ACTIONS: readonly QueueAction[] = ["skip", "mark", "requeue"];

/**
 * One action on one Hevy workout's way to Garmin (#1279). `skip` never uploads it, `mark` records
 * that it is on Garmin already (as `activity_id` when one is given), and `requeue` puts a skipped,
 * marked or refused workout back for the next sync. Each is a new ledger row.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ hevyId: string }> }) {
  const { hevyId } = await params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; activity_id?: unknown } | null;
  const action = body?.action;
  if (typeof action !== "string" || !ACTIONS.includes(action as QueueAction)) {
    return NextResponse.json({ error: "action must be skip, mark or requeue" }, { status: 400 });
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
    const result = await applyQueueAction(sql, hevyId, action as QueueAction, parsed.id, ctx);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ hevyId, state: result.state });
  } catch (err) {
    console.error("Error changing a Hevy workout's Garmin state:", err);
    return NextResponse.json({ error: "Failed to change the workout" }, { status: 500 });
  }
}
