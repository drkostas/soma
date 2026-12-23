import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

/**
 * Mark an ingredient as a favourite or take the mark off (#1293). POST `{ id, favourite }` sets it to
 * the value sent rather than flipping it, so a request sent twice ends the same.
 */
export async function POST(req: NextRequest) {
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof b.id !== "string" || !b.id || typeof b.favourite !== "boolean") {
    return NextResponse.json({ error: "id and favourite (true or false) are required" }, { status: 400 });
  }
  const rows = (await getDb()`
    UPDATE ingredients SET is_favorite = ${b.favourite} WHERE id = ${b.id} RETURNING id, is_favorite
  `) as { id: string; is_favorite: boolean }[];
  if (rows.length === 0) return NextResponse.json({ error: "there is no such ingredient" }, { status: 404 });
  return NextResponse.json({ id: rows[0].id, favourite: rows[0].is_favorite });
}
