import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getDb } from "@/lib/db";
import { DEMO_DATA_TAG } from "@/lib/demo-cdn";

/**
 * POST /api/demo/refresh `{ "published": "<id>" }`: forget every stored answer of the public demo.
 *
 * The demo's pages, API answers and database reads are kept for hours (lib/demo-cdn.ts, lib/db.ts).
 * demo/publish.sh replaces the whole database under them, so without this call the site went on
 * showing the days before the publish, and a page could mix the two.
 *
 * It is the only write the demo's gate lets through (proxy.ts), and no secret opens it. The publish
 * leaves a random id as the comment of the schema `public`, and the caller has to know it, so the
 * caller is whoever wrote the database last. The id is part of the query, and it changes with every
 * publish, so the read below is never answered from what an earlier publish stored.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PUBLISH_ID = /^[0-9a-f]{64}$/;

export async function POST(req: Request) {
  if (process.env.DEMO_MODE?.trim() !== "true") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { published?: unknown } | null;
  const id = body?.published;
  if (typeof id !== "string" || !PUBLISH_ID.test(id)) {
    return NextResponse.json({ error: "published must be the id of the last publish" }, { status: 400 });
  }
  const [row] = await getDb()`
    SELECT obj_description('public'::regnamespace, 'pg_namespace') = ${`published ${id}`} AS known`;
  if (row?.known !== true) return NextResponse.json({ error: "This is not the id of the last publish" }, { status: 403 });
  // expire 0: the next request waits for the new answer and is never given the old one.
  revalidateTag(DEMO_DATA_TAG, { expire: 0 });
  return NextResponse.json({ refreshed: true });
}
