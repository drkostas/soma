import { NextRequest, NextResponse } from "next/server";
import { applyReminderChanges, mergeReminders } from "macro-engine-core";
import { getDb, type QueryFn } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/** What is stored, or undefined before the setup. Read through to_jsonb, so a database without the column answers an empty value. */
async function stored(sql: QueryFn): Promise<{ saved: unknown } | undefined> {
  const rows = (await sql`SELECT to_jsonb(p) -> 'reminders' AS saved FROM nutrition_profile p WHERE id = 1`) as { saved: unknown }[];
  return rows[0];
}

/** What needs no reminder on `date` any more: slots with a meal or skipped, a weigh-in, a closed day. */
async function doneOn(sql: QueryFn, date: string): Promise<string[]> {
  const [meals, day, weighIns] = (await Promise.all([
    sql`SELECT DISTINCT meal_slot FROM meal_log WHERE date = ${date}`,
    sql`SELECT status, skipped_slots FROM nutrition_day WHERE date = ${date}`,
    sql`SELECT 1 FROM weight_log WHERE date = ${date} LIMIT 1`,
  ])) as [{ meal_slot: string }[], { status: string; skipped_slots: string[] | null }[], unknown[]];
  return [
    ...meals.map((m) => m.meal_slot),
    ...(day[0]?.skipped_slots ?? []),
    ...(weighIns.length ? ["weigh_in"] : []),
    ...(day[0]?.status === "closed" ? ["close_day"] : []),
  ];
}

/**
 * Every reminder with its time and whether it is on, and what is already done today (#1376):
 * `{ reminders, done_today }`. The phone app schedules its notifications from this.
 */
export async function GET() {
  const sql = getDb();
  const [row, done] = await Promise.all([stored(sql), doneOn(sql, await todayForRequest())]);
  return NextResponse.json({ reminders: mergeReminders(row?.saved), done_today: done });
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
