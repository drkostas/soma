import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { applyLogChange, parseLogChange } from "@/lib/log-restore";

/**
 * Undo for the food log (#1375, lib/log-restore). POST `{ meals?, drinks?, remove_meals? }` puts back
 * rows that a delete or a copied day answered, and removes meals that the action had added.
 */
export async function POST(req: NextRequest) {
  const change = parseLogChange(await req.json().catch(() => null));
  if (!change) return NextResponse.json({ error: "send the removed meals or drinks, or the ids of meals to remove" }, { status: 400 });
  return NextResponse.json(await applyLogChange(getDb(), change));
}
