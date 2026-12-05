import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readJsonObject, signInFailed, signInWithCode } from "@/lib/garmin-sign-in";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/connections/garmin/login-code  { session_id, mfa_code }
 *
 * Step 2 of the Garmin sign-in (#1282), after step 1 answered `needs_mfa`. A wrong code answers
 * `mfa_failed`, and the same session takes another code.
 */
export async function POST(req: NextRequest) {
  const body = await readJsonObject(req);
  const sessionId = typeof body?.session_id === "string" ? body.session_id.trim() : "";
  const code = typeof body?.mfa_code === "string" ? body.mfa_code.trim() : "";
  if (!sessionId || !code) {
    return NextResponse.json({ status: "error", error: "Enter the code Garmin sent you." }, { status: 400 });
  }
  try {
    return await signInWithCode(getDb(), sessionId, code);
  } catch (err) {
    return signInFailed(err);
  }
}
