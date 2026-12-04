import { NextRequest, NextResponse } from "next/server";
import { isWatchStrategy } from "hevy2garmin";
import { getDb } from "@/lib/db";
import { parseSetTimingInput } from "@/lib/garmin-upload-settings";
import { parseStartDateInput } from "@/lib/garmin-start-date";


export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sql = getDb();
  const { id } = await params;
  try {
    const body = await req.json();
    if ("enabled" in body) {
      const rows = await sql`
        UPDATE sync_rules SET enabled = ${body.enabled} WHERE id = ${Number(id)}
        RETURNING id, source_platform, activity_type, destinations, enabled, priority
      `;
      if (rows.length === 0) return NextResponse.json({ error: "Rule not found" }, { status: 404 });
      return NextResponse.json({ rule: rows[0] });
    }
    if ("watch_strategy" in body) {
      // What happens to a gym workout the watch recorded too (#1270). Only a rule that sends to
      // Garmin has a watch to meet, so any other rule is left alone and answered 404.
      if (!isWatchStrategy(body.watch_strategy)) {
        return NextResponse.json({ error: "watch_strategy must be merge, replace or describe" }, { status: 400 });
      }
      const rows = await sql`
        UPDATE sync_rules
        SET destinations = jsonb_set(destinations, '{garmin,watch_strategy}', to_jsonb(${body.watch_strategy}::text))
        WHERE id = ${Number(id)} AND destinations->'garmin' IS NOT NULL
        RETURNING id, source_platform, activity_type, destinations, enabled, priority
      `;
      if (rows.length === 0) return NextResponse.json({ error: "No Garmin rule with that id" }, { status: 404 });
      return NextResponse.json({ rule: rows[0] });
    }
    if ("photos" in body) {
      // Whether the workout's Hevy photos go up to its Garmin activity (#1278). On by default.
      if (typeof body.photos !== "boolean") {
        return NextResponse.json({ error: "photos must be true or false" }, { status: 400 });
      }
      const rows = await sql`
        UPDATE sync_rules
        SET destinations = jsonb_set(destinations, '{garmin,photos}', to_jsonb(${body.photos}::boolean))
        WHERE id = ${Number(id)} AND destinations->'garmin' IS NOT NULL
        RETURNING id, source_platform, activity_type, destinations, enabled, priority
      `;
      if (rows.length === 0) return NextResponse.json({ error: "No Garmin rule with that id" }, { status: 404 });
      return NextResponse.json({ rule: rows[0] });
    }
    if ("set_timing" in body) {
      // How long a set and a rest are assumed to last in the FIT and in a merge (#1278). Blank
      // fields are dropped, so an empty form goes back to hevy2garmin's defaults.
      const parsed = parseSetTimingInput(body.set_timing);
      if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
      const rows = await sql`
        UPDATE sync_rules
        SET destinations = jsonb_set(destinations, '{garmin,set_timing}', ${JSON.stringify(parsed.timing)}::jsonb)
        WHERE id = ${Number(id)} AND destinations->'garmin' IS NOT NULL
        RETURNING id, source_platform, activity_type, destinations, enabled, priority
      `;
      if (rows.length === 0) return NextResponse.json({ error: "No Garmin rule with that id" }, { status: 404 });
      return NextResponse.json({ rule: rows[0] });
    }
    if ("start_date" in body) {
      // The day before which no workout is uploaded (#1279). Blank removes it, and every older
      // workout that is still waiting becomes a candidate again.
      const parsed = parseStartDateInput(body.start_date);
      if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
      const rows = parsed.startDate
        ? await sql`
            UPDATE sync_rules
            SET destinations = jsonb_set(destinations, '{garmin,start_date}', to_jsonb(${parsed.startDate}::text))
            WHERE id = ${Number(id)} AND destinations->'garmin' IS NOT NULL
            RETURNING id, source_platform, activity_type, destinations, enabled, priority
          `
        : await sql`
            UPDATE sync_rules
            SET destinations = destinations #- '{garmin,start_date}'
            WHERE id = ${Number(id)} AND destinations->'garmin' IS NOT NULL
            RETURNING id, source_platform, activity_type, destinations, enabled, priority
          `;
      if (rows.length === 0) return NextResponse.json({ error: "No Garmin rule with that id" }, { status: 404 });
      return NextResponse.json({ rule: rows[0] });
    }
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  } catch (err) {
    console.error("Error updating rule:", err);
    return NextResponse.json({ error: "Failed to update rule" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sql = getDb();
  const { id } = await params;
  try {
    const rows = await sql`DELETE FROM sync_rules WHERE id = ${Number(id)} RETURNING id`;
    if (rows.length === 0) return NextResponse.json({ error: "Rule not found" }, { status: 404 });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("Error deleting rule:", err);
    return NextResponse.json({ error: "Failed to delete rule" }, { status: 500 });
  }
}
