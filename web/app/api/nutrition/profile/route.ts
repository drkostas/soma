import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { checkProfilePatch, readProfile, saveProfile } from "@/lib/nutrition-profile";
import { todayForRequest } from "@/lib/request-tz";

// nodejs (not edge): imports the CJS macro-engine-core package, like the other nutrition routes.
export const runtime = "nodejs";

/** The settings on the nutrition settings page (#1375, lib/nutrition-profile): `{ values }`, null before the setup. */
export async function GET() {
  return NextResponse.json({ values: await readProfile(getDb()) });
}

/** Change one or more. PATCH `{ target_bf_pct: 14 }` answers the stored `{ values }`, or 400 with an error per setting. */
export async function PATCH(req: NextRequest) {
  const today = await todayForRequest();
  const checked = checkProfilePatch(await req.json().catch(() => null), today);
  if (!checked.ok) return NextResponse.json({ errors: checked.errors }, { status: 400 });
  const sql = getDb();
  if (!(await readProfile(sql))) return NextResponse.json({ errors: { _: "set up nutrition first" } }, { status: 404 });
  await saveProfile(sql, checked.values, today);
  return NextResponse.json({ values: await readProfile(sql) });
}
