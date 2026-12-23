import { NextRequest, NextResponse } from "next/server";
import { applyReminderChanges, mergeReminders } from "macro-engine-core";
import { getDb, type QueryFn } from "@/lib/db";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/** What is stored, or undefined before the setup. Read through to_jsonb, so a database without the column answers an empty value. */
async function stored(sql: QueryFn): Promise<{ saved: unknown } | undefined> {
  const rows = (await sql`SELECT to_jsonb(p) -> 'reminders' AS saved FROM nutrition_profile p WHERE id = 1`) as { saved: unknown }[];
  return rows[0];
}

/** Every reminder with its time and whether it is on (#1376): `{ reminders }`. The phone app schedules them. */
export async function GET() {
  return NextResponse.json({ reminders: mergeReminders((await stored(getDb()))?.saved) });
}

/** Change one or more. PATCH `{ changes: [{ id: "lunch", time: "13:00", enabled: true }] }` answers the stored `{ reminders }`. */
export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { changes?: unknown } | null;
  const sql = getDb();
  const row = await stored(sql);
  if (!row) return NextResponse.json({ error: "set up nutrition first" }, { status: 404 });
  const next = applyReminderChanges(row.saved, body?.changes);
  if (!next.ok) return NextResponse.json({ error: next.error }, { status: 400 });
  const save = next.reminders.map(({ id, time, enabled }) => ({ id, time, enabled }));
  await sql`UPDATE nutrition_profile SET reminders = ${JSON.stringify(save)}::jsonb WHERE id = 1`;
  return NextResponse.json({ reminders: next.reminders });
}
