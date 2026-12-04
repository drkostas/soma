import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { SYNC_BUSY_MESSAGE, syncLockHeld } from "@/lib/sync-lock";

export const runtime = "nodejs";

const GITHUB_OWNER = process.env.GITHUB_REPO_OWNER ?? "drkostas";
const GITHUB_REPO = process.env.GITHUB_REPO_NAME ?? "soma";

export async function POST() {
  const sql = getDb();

  try {
    // Prevent double-triggering while a sync is writing to Garmin (#1281). This used to look for a
    // sync_log row with status 'running', which only the old Python pipeline wrote: the TypeScript
    // pipeline records a run once it ends, so that check matched nothing from July 2026 on. The
    // sync lock is held while a run writes to Garmin, which is the part a second run must not
    // overlap.
    if (await syncLockHeld(sql)) {
      return NextResponse.json({ started: false, reason: SYNC_BUSY_MESSAGE }, { status: 409 });
    }

    const pat = process.env.GITHUB_PAT;
    if (!pat) {
      return NextResponse.json(
        { started: false, error: "GITHUB_PAT not configured" },
        { status: 500 }
      );
    }

    // Trigger GitHub Actions workflow via repository_dispatch
    const resp = await fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ event_type: "sync-trigger" }),
      }
    );

    if (!resp.ok) {
      const text = await resp.text();
      console.error("[sync] GitHub dispatch failed:", resp.status, text);
      return NextResponse.json(
        { started: false, error: `GitHub API error: ${resp.status}` },
        { status: 502 }
      );
    }

    return NextResponse.json({ started: true });
  } catch (err) {
    console.error("Error triggering sync:", err);
    return NextResponse.json(
      { started: false, error: "Failed to trigger sync" },
      { status: 500 }
    );
  }
}
