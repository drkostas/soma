/**
 * Race results entered by hand (#1285).
 *
 * GET lists them, newest first, each with the VDOT its distance and time imply. POST adds one, after
 * banister's checkRaceResult has checked it, the same check the phone app's form previews. DELETE
 * ?id= removes one.
 *
 * The VDOT is derived here from distance and time (banister's vdotFromRace) and never stored. The
 * hourly sync's Banister fit reads the same rows as anchors, so the current VDOT moves after the
 * next sync, not on save: the fit takes one to three minutes, too long for a request.
 */
import { NextResponse, type NextRequest } from "next/server";
import { checkRaceResult, raceDistanceLabel, vdotFromRace, type TypedRaceResult } from "banister";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";

export const dynamic = "force-dynamic";

interface RaceRow {
  id: number;
  race_date: string;
  distance_m: string | number;
  time_seconds: string | number;
  name: string | null;
}

function present(r: RaceRow) {
  const distanceM = Number(r.distance_m);
  const timeSeconds = Number(r.time_seconds);
  return {
    id: r.id,
    date: r.race_date,
    distanceM,
    distanceLabel: raceDistanceLabel(distanceM),
    timeSeconds,
    name: r.name,
    vdot: Math.round(vdotFromRace(distanceM, timeSeconds) * 10) / 10,
  };
}

/** True when the error is Postgres' undefined_table, the migration not applied yet. */
function noTable(err: unknown): boolean {
  return (err as { code?: string })?.code === "42P01";
}

export async function GET() {
  const sql = getDb();
  try {
    // race_date::text, never the bare DATE: node-postgres turns a DATE into a Date at the server's
    // midnight, and JSON would send the day before for any zone east of the server.
    const rows = (await sql`
      SELECT id, race_date::text AS race_date, distance_m, time_seconds, name
      FROM race_result ORDER BY race_date DESC, id DESC`) as RaceRow[];
    return NextResponse.json({ results: rows.map(present) });
  } catch (err) {
    if (noTable(err)) return NextResponse.json({ results: [], unavailable: "race_result table missing" });
    throw err;
  }
}

export async function POST(request: NextRequest) {
  let body: TypedRaceResult;
  try {
    body = (await request.json()) as TypedRaceResult;
  } catch {
    return NextResponse.json({ error: "Expected JSON with date, distance and time." }, { status: 400 });
  }
  const accepted = checkRaceResult(body ?? {}, await todayForRequest());
  if (!accepted.ok) return NextResponse.json({ error: accepted.error }, { status: 400 });

  const { raceDate, distanceM, timeSeconds, name } = accepted.value;
  const sql = getDb();
  try {
    const rows = (await sql`
      INSERT INTO race_result (race_date, distance_m, time_seconds, name)
      VALUES (${raceDate}, ${distanceM}, ${timeSeconds}, ${name})
      RETURNING id, race_date::text AS race_date, distance_m, time_seconds, name`) as RaceRow[];
    return NextResponse.json({ result: present(rows[0]) }, { status: 201 });
  } catch (err) {
    if (noTable(err)) {
      return NextResponse.json({ error: "Race results are not set up on this database yet." }, { status: 503 });
    }
    throw err;
  }
}

export async function DELETE(request: NextRequest) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Give the race's id." }, { status: 400 });
  const sql = getDb();
  try {
    const rows = await sql`DELETE FROM race_result WHERE id = ${id} RETURNING id`;
    if (!rows.length) return NextResponse.json({ error: "No race with that id." }, { status: 404 });
    return NextResponse.json({ deleted: id });
  } catch (err) {
    if (noTable(err)) return NextResponse.json({ error: "No race with that id." }, { status: 404 });
    throw err;
  }
}
