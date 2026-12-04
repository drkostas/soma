import { NextResponse } from "next/server";
import { GarminAuth, DBTokenStore } from "garmin-auth";
import { getDb } from "@/lib/db";
import { uploadEnrichedToGarmin } from "@/lib/hevy-upload";
import { SYNC_BUSY_MESSAGE, withGarminSyncLock } from "@/lib/sync-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Hevy→Garmin FIT upload (#184 phase 2). NOT scheduled in vercel.json — invoked
 * MANUALLY only. Uploading creates real Garmin activities that forward to Strava,
 * so this defaults to DRY RUN: it reports which workouts would upload (after the
 * dedup) WITHOUT uploading. Pass `?live=1` to actually fire.
 *
 * Being a manual run, it does not hold a new workout back for the watch's grace period (#1268):
 * whoever calls it wants the upload now. The hourly pipeline keeps the wait.
 *
 * CRON_SECRET-gated.
 */
export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return NextResponse.json({ error: "DATABASE_URL not set" }, { status: 500 });

  const live = new URL(req.url).searchParams.get("live") === "1";
  const sql = getDb();
  try {
    const client = await new GarminAuth({ store: new DBTokenStore(databaseUrl) }).client();
    const upload = () => uploadEnrichedToGarmin(sql, client, { dryRun: !live, waitForWatch: false });
    // A live run writes to Garmin, so it takes the sync lock (#1281). A dry run touches nothing.
    const run = live ? await withGarminSyncLock(sql, upload) : { ran: true as const, value: await upload() };
    if (!run.ran) return NextResponse.json({ ok: false, error: SYNC_BUSY_MESSAGE }, { status: 409 });
    return NextResponse.json({ ok: true, mode: live ? "LIVE" : "dry-run", ...run.value });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
