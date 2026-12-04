import { NextResponse } from "next/server";
import { GarminAuth, DBTokenStore } from "garmin-auth";
import { getDb } from "@/lib/db";
import { deleteDuplicateActivity } from "@/lib/duplicate-delete";
import { SYNC_BUSY_MESSAGE, withGarminSyncLock } from "@/lib/sync-lock";

export const runtime = "nodejs";

interface ResolveRequest {
  survivorId: number;
  deleteId: number;
  mergedFields: {
    activityName?: string;
    activityType?: { typeKey: string };
    startTimeGMT?: string;
    duration?: number;
    distance?: number;
    calories?: number;
    averageHR?: number;
    maxHR?: number;
  };
}

export async function POST(request: Request) {
  const sql = getDb();

  try {
    const body: ResolveRequest = await request.json();
    const { survivorId, deleteId, mergedFields } = body;

    if (!survivorId || !deleteId || survivorId === deleteId) {
      return NextResponse.json(
        { error: "Invalid survivorId/deleteId" },
        { status: 400 }
      );
    }

    // A delete under a running sync could remove an activity the sync is adopting, so both steps
    // run under the sync lock, and a busy answer changes nothing (#1281).
    const run = await withGarminSyncLock(sql, async () => {
      // Step 1: Update survivor's summary JSON with merged fields
      // Fetch current summary
      const [survivor] = await sql`
        SELECT raw_json FROM garmin_activity_raw
        WHERE activity_id = ${survivorId} AND endpoint_name = 'summary'
      `;

      if (!survivor) {
        return NextResponse.json(
          { error: `Survivor activity ${survivorId} not found` },
          { status: 404 }
        );
      }

      const updatedJson = { ...survivor.raw_json };

      // Apply merged fields
      if (mergedFields.activityName !== undefined)
        updatedJson.activityName = mergedFields.activityName;
      if (mergedFields.activityType !== undefined)
        updatedJson.activityType = { ...updatedJson.activityType, ...mergedFields.activityType };
      if (mergedFields.startTimeGMT !== undefined)
        updatedJson.startTimeGMT = mergedFields.startTimeGMT;
      if (mergedFields.duration !== undefined)
        updatedJson.duration = mergedFields.duration;
      if (mergedFields.distance !== undefined)
        updatedJson.distance = mergedFields.distance;
      if (mergedFields.calories !== undefined)
        updatedJson.calories = mergedFields.calories;
      if (mergedFields.averageHR !== undefined)
        updatedJson.averageHR = mergedFields.averageHR;
      if (mergedFields.maxHR !== undefined)
        updatedJson.maxHR = mergedFields.maxHR;

      // Update in DB
      await sql`
        UPDATE garmin_activity_raw
        SET raw_json = ${JSON.stringify(updatedJson)}::jsonb, synced_at = NOW()
        WHERE activity_id = ${survivorId} AND endpoint_name = 'summary'
      `;

      // Step 2: Delete the loser on Garmin Connect, then its local rows (lib/duplicate-delete.ts).
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) {
        return NextResponse.json({ error: "DATABASE_URL not set" }, { status: 500 });
      }
      const client = await new GarminAuth({ store: new DBTokenStore(databaseUrl) }).client();
      const result = await deleteDuplicateActivity(sql, client, deleteId);
      if (!result.garminDeleted) {
        console.error("[dedup] Garmin delete failed:", result.error);
        return NextResponse.json(
          { success: false, survivorId, deleteId, ...result },
          { status: 502 }
        );
      }

      return NextResponse.json({ success: true, survivorId, deleteId, ...result });
    });
    if (!run.ran) return NextResponse.json({ error: SYNC_BUSY_MESSAGE }, { status: 409 });
    return run.value;
  } catch (error) {
    console.error("Resolve error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
