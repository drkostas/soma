import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * A new install runs only schema.sql, so a migration that is missing from it leaves every new
 * database without that table or column (#1365). The first part of schema.sql is a dump that already
 * holds the migrations up to 4 December 2026. Each later one is copied to the end of the file.
 */
const DUMPED_THROUGH = "2026-12-04";
const dir = join(__dirname, "migrations");
const schema = readFileSync(join(__dirname, "schema.sql"), "utf8");
const later = readdirSync(dir)
  .filter((name) => /^\d{4}-\d{2}-\d{2}-.*\.sql$/.test(name) && name.slice(0, 10) > DUMPED_THROUGH)
  .sort();

describe("schema.sql holds every migration", () => {
  it("finds the migrations it should check", () => {
    expect(later).toContain("2026-12-05-race-result.sql");
    expect(later).not.toContain("2026-12-04-routines-garmin.sql");
  });

  it.each(later)("%s is in schema.sql", (name) => {
    const text = readFileSync(join(dir, name), "utf8").trim();
    expect(schema.includes(text), `add the text of migrations/${name} to the end of schema.sql`).toBe(true);
  });
});
