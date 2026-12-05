import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readJsonObject, signInFailed, signInWithPassword } from "@/lib/garmin-sign-in";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/connections/garmin/login  { email, password }
 *
 * Step 1 of the Garmin sign-in (#1282). Answers `connected` once the session is stored,
 * `needs_mfa` with a session id when Garmin sends a two-factor code (step 2 is
 * /api/connections/garmin/login-code), or an error with words for the person signing in.
 * The password is passed to the sign-in client for this request only, never stored or logged.
 */
export async function POST(req: NextRequest) {
  const body = await readJsonObject(req);
  if (!body) return NextResponse.json({ status: "error", error: "Send the email and password as JSON." }, { status: 400 });
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ status: "error", error: "Enter your Garmin email and password." }, { status: 400 });
  }
  try {
    return await signInWithPassword(getDb(), email, password);
  } catch (err) {
    return signInFailed(err);
  }
}
