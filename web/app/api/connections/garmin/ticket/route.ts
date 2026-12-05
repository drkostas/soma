import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { extractGarminTicket } from "@/lib/garmin-ticket";
import { readJsonObject, signInFailed, signInWithTicket } from "@/lib/garmin-sign-in";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/connections/garmin/ticket  { ticket }
 *
 * The manual sign-in fallback (#1282). The person signs in on Garmin's own page and pastes the
 * address it ends on, which carries an `ST-...` ticket. The ticket is exchanged for a session on
 * the server, through garmin-auth's sign-in client, and the session is stored. Before #1282 the
 * browser exchanged it at the Worker itself and posted the tokens here, so the tokens passed
 * through the page.
 */
export async function POST(req: NextRequest) {
  const body = await readJsonObject(req);
  const ticket = typeof body?.ticket === "string" ? extractGarminTicket(body.ticket) : null;
  if (!ticket) {
    return NextResponse.json(
      { status: "error", error: "Paste the whole address Garmin showed after you signed in. It contains ticket=ST-..." },
      { status: 400 },
    );
  }
  try {
    return await signInWithTicket(getDb(), ticket);
  } catch (err) {
    return signInFailed(err);
  }
}
