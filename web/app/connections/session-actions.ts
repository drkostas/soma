"use server";

import { auth, signOut } from "@/auth";
import { getDb } from "@/lib/db";
import { raiseSessionEpoch } from "@/lib/session-epoch";

export type SessionActionState = { error: string } | null;

/** Sign this browser out of the dashboard. */
export async function signOutHere(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}

/**
 * Sign every browser out of the dashboard, this one included (#1282). Raising the epoch ends
 * every other session on its next request, and this one is signed out at once.
 */
export async function signOutEverywhere(_prev: SessionActionState): Promise<SessionActionState> {
  // A server action can be called from any page, /login included, so it checks the session itself.
  if (!(await auth())) return { error: "Sign in first." };
  try {
    await raiseSessionEpoch(getDb());
  } catch (err) {
    console.error("sign out everywhere:", err instanceof Error ? err.message : err);
    return { error: "soma could not sign out the other browsers, so every browser is still signed in. Try again." };
  }
  await signOut({ redirectTo: "/login" });
  return null;
}
