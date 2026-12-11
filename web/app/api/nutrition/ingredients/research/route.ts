import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { cleanBarcode, ingredientByBarcode, lookupBarcode, searchUsda, searchOpenFoodFacts, type Proposal } from "@/lib/ingredient-research";

export const dynamic = "force-dynamic";

/**
 * POST { query } → { query, proposals: [...], warnings: [...] }
 * Researches an ingredient in the local USDA table and Open Food Facts, stores every
 * candidate as an `ingredient_proposals` row (status pending) and returns them ranked.
 * Never writes to `ingredients` — that takes a confirm (soma#678, T3a).
 *
 * A query that is a barcode (7 to 14 digits, as typed on the web or scanned by the app) is looked up
 * in Open Food Facts by that code instead (#1293), and `known` names a confirmed ingredient that
 * already has it, so the same product is not added twice.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { query?: string };
  const query = (body.query ?? "").trim();
  if (query.length < 2 || query.length > 80) return NextResponse.json({ error: "query must be 2–80 characters" }, { status: 400 });

  const sql = getDb();
  const warnings: string[] = [];
  const code = cleanBarcode(query);
  let known: { id: string; name: string } | null = null;
  let ranked: Proposal[];
  if (code) {
    known = await ingredientByBarcode(sql, code);
    const found = await lookupBarcode(code).catch((e: Error) => { warnings.push(`off: ${e.message}`); return null; });
    ranked = found?.status === "found" ? [found.proposal] : [];
    if (found?.status === "not_found") warnings.push(`Open Food Facts has no product with barcode ${code}. Research it by its name instead.`);
    if (found?.status === "no_nutrition") warnings.push(`Open Food Facts has ${found.name ?? `barcode ${code}`} but no calories on its label. Research it by its name instead.`);
  } else {
    const [usda, off] = await Promise.all([
      searchUsda(sql, query).catch((e: Error) => { warnings.push(`usda: ${e.message}`); return [] as Proposal[]; }),
      searchOpenFoodFacts(query).catch((e: Error) => { warnings.push(`off: ${e.message}`); return [] as Proposal[]; }),
    ]);
    ranked = [...usda, ...off].sort((a, b) => b.confidence - a.confidence);
  }

  const proposals: (Proposal & { id: number })[] = [];
  for (const p of ranked) {
    const rows = (await sql`
      INSERT INTO ingredient_proposals
        (query, name, calories_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, fiber_per_100g,
         source, source_id, source_url, confidence, rationale, flags)
      VALUES (${query}, ${p.brand ? `${p.name} — ${p.brand}` : p.name}, ${p.calories_per_100g}, ${p.protein_per_100g},
              ${p.carbs_per_100g}, ${p.fat_per_100g}, ${p.fiber_per_100g},
              ${p.source}, ${p.source_id}, ${p.source_url}, ${p.confidence}, ${p.rationale}, ${p.flags})
      RETURNING id`) as { id: number }[];
    proposals.push({ ...p, id: rows[0].id });
  }
  return NextResponse.json({ query, barcode: code, known, proposals, warnings });
}
