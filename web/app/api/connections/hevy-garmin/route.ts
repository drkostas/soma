import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGarminSyncSettings } from "@/lib/gym-watch";
import { allowedActions, loadQueueRows, queueState, STATE_WORDS } from "@/lib/hevy-garmin-queue";

export const dynamic = "force-dynamic";

/**
 * Where each Hevy workout stands on its way to Garmin (#1279): every workout that is waiting or
 * that the user or Garmin stopped, and the rest of the last 30 days. Each row carries its state,
 * the words for it and the actions it offers.
 */
export async function GET() {
  const sql = getDb();
  try {
    const now = new Date();
    const settings = await getGarminSyncSettings(sql);
    const ctx = { startDate: settings.startDate, graceMinutes: settings.graceMinutes, now };
    const rows = await loadQueueRows(sql, now);
    const workouts = rows.map((r) => {
      const state = queueState(r, ctx);
      return {
        hevyId: r.hevy_id,
        title: r.title,
        startTime: r.start_time,
        workoutDate: r.workout_date,
        state,
        words: STATE_WORDS[state],
        activityId: r.latest_activity_id ?? r.garmin_activity_id,
        error: state === "stuck" || state === "retrying" ? r.latest_error : null,
        refusals: r.refusals,
        actions: allowedActions(state, Boolean(r.latest_activity_id)),
      };
    });
    return NextResponse.json({ workouts, startDate: settings.startDate, graceMinutes: settings.graceMinutes });
  } catch (err) {
    console.error("Error reading the Hevy to Garmin queue:", err);
    return NextResponse.json({ error: "Failed to read the Hevy to Garmin queue" }, { status: 500 });
  }
}
