import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { rangeToDays } from "@/lib/time-ranges";
import { todayForRequest } from "@/lib/request-tz";


/**
 * Per-km split analysis + fastest single-km splits as JSON for the app running
 * screen (the web reads garmin_activity_raw server-side). Mirrors
 * getSplitAnalysis + getBestSplits in app/running/page.tsx.
 */
export async function GET(request: Request) {
  // The calendar date on the device that makes this request, never the database's New York clock.
  const today = await todayForRequest();
  const { searchParams } = new URL(request.url);
  // Match web exactly: map the app's 10 range tokens via web's rangeToDays.
  const days = rangeToDays(searchParams.get("range") || undefined);

  const sql = getDb();

  const perKm = (await sql`
    WITH recent_activities AS (
      SELECT activity_id FROM garmin_activity_raw
      WHERE endpoint_name = 'summary'
        AND raw_json->'activityType'->>'typeKey' IN ('running', 'treadmill_running')
        AND (raw_json->>'startTimeLocal')::timestamp >= ${today}::date - ${days}::int
    ),
    split_data AS (
      SELECT (lap->>'lapIndex')::int as lap_index,
        (lap->>'distance')::float as distance,
        (lap->>'duration')::float as duration,
        (lap->>'averageHR')::float as avg_hr,
        (lap->>'averageRunCadence')::float as cadence
      FROM garmin_activity_raw s, jsonb_array_elements(s.raw_json->'lapDTOs') as lap
      WHERE s.endpoint_name = 'splits'
        AND s.activity_id IN (SELECT activity_id FROM recent_activities)
        AND (lap->>'distance')::float BETWEEN 800 AND 1200
        AND (lap->>'duration')::float > 0
    )
    SELECT lap_index as km, COUNT(*) as runs,
      AVG(duration / NULLIF(distance / 1000.0, 0) / 60.0) as avg_pace,
      AVG(avg_hr) as avg_hr, AVG(cadence) as avg_cadence,
      PERCENTILE_CONT(0.1) WITHIN GROUP (ORDER BY duration / NULLIF(distance / 1000.0, 0) / 60.0) as fast_pace,
      PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY duration / NULLIF(distance / 1000.0, 0) / 60.0) as slow_pace
    FROM split_data WHERE lap_index < 15
    GROUP BY lap_index HAVING COUNT(*) >= 10 ORDER BY lap_index ASC
  `) as { km: number; runs: number; avg_pace: number | null; avg_hr: number | null; avg_cadence: number | null; fast_pace: number | null; slow_pace: number | null }[];

  const best = (await sql`
    WITH recent_activities AS (
      SELECT activity_id FROM garmin_activity_raw
      WHERE endpoint_name = 'summary'
        AND raw_json->'activityType'->>'typeKey' IN ('running', 'treadmill_running')
        AND (raw_json->>'startTimeLocal')::timestamp >= ${today}::date - ${days}::int
    ),
    split_data AS (
      SELECT s.activity_id, (lap->>'lapIndex')::int as lap_index,
        (lap->>'distance')::float as distance, (lap->>'duration')::float as duration
      FROM garmin_activity_raw s, jsonb_array_elements(s.raw_json->'lapDTOs') as lap
      WHERE s.endpoint_name = 'splits'
        AND s.activity_id IN (SELECT activity_id FROM recent_activities)
        AND (lap->>'distance')::float BETWEEN 800 AND 1200
        AND (lap->>'duration')::float > 0
    ),
    with_pace AS (SELECT *, duration / NULLIF(distance / 1000.0, 0) / 60.0 as pace FROM split_data)
    SELECT wp.lap_index as km, wp.pace,
      (sm.raw_json->>'startTimeLocal')::text as date,
      (sm.raw_json->>'activityName')::text as activity_name
    FROM with_pace wp
    JOIN garmin_activity_raw sm ON sm.activity_id = wp.activity_id AND sm.endpoint_name = 'summary'
    WHERE wp.pace BETWEEN 2.5 AND 10
    ORDER BY wp.pace ASC LIMIT 5
  `) as { km: number; pace: number; date: string; activity_name: string | null }[];

  return NextResponse.json({ perKm, best });
}
