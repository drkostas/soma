import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * `next build` stores a page once unless something in it waits for a request. The build has no database
 * (#940), so a page that reads it is stored empty, and every release then serves the empty page first.
 * Reading the timezone cookie does not count, because the demo skips it.
 */
const READS_DB = /from "@\/lib\/(db|live-plan)"/;
const WAITS = /^\s*(const .+ = )?await (searchParams|connection\(\));|^export const dynamic = "force-dynamic"/m;

describe("pages that read the database", () => {
  const pages = readdirSync(__dirname, { recursive: true, encoding: "utf8" })
    .filter((f) => path.basename(f) === "page.tsx")
    .map((f) => ({ f, text: readFileSync(path.join(__dirname, f), "utf8") }))
    .filter(({ text }) => READS_DB.test(text));

  it("finds the pages", () => expect(pages.length).toBeGreaterThan(5));

  it("are made on request, never at build time", () => {
    expect(pages.filter(({ text }) => !WAITS.test(text)).map(({ f }) => f)).toEqual([]);
  });

  it("does not accept a wait that only some deployments reach", () => {
    expect(WAITS.test('  if (process.env.DEMO_MODE !== "true") await connection();')).toBe(false);
    expect(WAITS.test("  const today = await todayForRequest();")).toBe(false);
  });
});
