import { NextRequest, NextResponse } from "next/server";
import { bearerMatches } from "@/lib/bearer";

/**
 * Hevy webhook endpoint — receives POST when a workout is saved.
 * Triggers a GitHub Actions sync workflow to fetch the new workout. That run merges the workout
 * into its watch recording as soon as the recording reaches Garmin, checking again for up to 25
 * minutes (#1281).
 *
 * Hevy is set up with HEVY_WEBHOOK_SECRET as its token. Without one set there is no way to tell
 * Hevy from anyone else, and anyone could start syncs, so the route refuses with 503 until it is
 * set, as hevy2garmin's does. The token is compared in constant time.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.HEVY_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Webhook not configured: HEVY_WEBHOOK_SECRET is unset." }, { status: 503 });
  }
  if (!bearerMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const workoutId = body?.workoutId;

  console.log(`[Hevy Webhook] Received workout: ${workoutId}`);

  // Trigger GitHub Actions sync workflow
  const ghToken = process.env.GITHUB_PAT;
  const repo = process.env.GITHUB_REPO || "drkostas/soma";

  if (ghToken) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${repo}/dispatches`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ghToken}`,
            Accept: "application/vnd.github.v3+json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            event_type: "sync-trigger",
            client_payload: { source: "hevy-webhook", workoutId },
          }),
        }
      );
      console.log(`[Hevy Webhook] GitHub dispatch: ${res.status}`);
    } catch (err) {
      console.error("[Hevy Webhook] GitHub dispatch failed:", err);
    }
  } else {
    console.warn("[Hevy Webhook] No GITHUB_PAT — cannot trigger sync");
  }

  // Must respond 200 within 5 seconds
  return NextResponse.json({ ok: true, workoutId });
}
