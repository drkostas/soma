import { beforeEach, describe, expect, it } from "vitest";
import type { QueryFn } from "./db";
import { logActivitySync } from "./hevy-upload";
import { hevyVersion, resetSourceVersionColumn, sourceVersionColumn } from "./sync-log-version";

/** A database whose ledger has the column, lacks it, or lacks it and may not add it. */
function fakeDb(column: "present" | "missing" | "refused") {
  const seen: string[] = [];
  const sql = (async (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join("?");
    seen.push(text);
    if (text.includes("information_schema.columns")) return column === "present" ? [{ found: 1 }] : [];
    if (text.includes("ALTER TABLE")) {
      if (column === "refused") throw new Error("must be owner of table activity_sync_log");
      return [];
    }
    return [];
  }) as QueryFn;
  return { sql, seen };
}

beforeEach(() => resetSourceVersionColumn());

describe("the workout's Hevy version", () => {
  it("is updated_at as Hevy wrote it", () => {
    expect(hevyVersion({ updated_at: " 2026-12-02T08:00:00.123Z " })).toBe("2026-12-02T08:00:00.123Z");
  });

  it("is null when there is none", () => {
    expect(hevyVersion({})).toBeNull();
    expect(hevyVersion({ updated_at: "" })).toBeNull();
    expect(hevyVersion({ updated_at: 5 })).toBeNull();
    expect(hevyVersion(null)).toBeNull();
  });
});

describe("the ledger's version column", () => {
  it("is used as it is when it exists", async () => {
    const db = fakeDb("present");
    expect(await sourceVersionColumn(db.sql)).toBe(true);
    expect(db.seen.some((t) => t.includes("ALTER TABLE"))).toBe(false);
  });

  it("is added on first use, once per process", async () => {
    const db = fakeDb("missing");
    expect(await sourceVersionColumn(db.sql)).toBe(true);
    expect(await sourceVersionColumn(db.sql)).toBe(true);
    expect(db.seen.filter((t) => t.includes("ALTER TABLE"))).toHaveLength(1);
  });

  it("is reported missing when the role may not add it, and tried again next time", async () => {
    const db = fakeDb("refused");
    expect(await sourceVersionColumn(db.sql)).toBe(false);
    expect(await sourceVersionColumn(db.sql)).toBe(false);
    expect(db.seen.filter((t) => t.includes("ALTER TABLE"))).toHaveLength(2);
  });
});

describe("writing a ledger row", () => {
  it("keeps the version with the row", async () => {
    const db = fakeDb("present");
    await logActivitySync(db.sql, { sourceId: "h-1", destination: "garmin", destinationId: "4242", status: "sent", sourceVersion: "2026-12-02T08:00:00Z" });
    expect(db.seen.at(-1)).toContain("source_version");
  });

  it("still writes the row where the column cannot be had", async () => {
    const db = fakeDb("refused");
    await logActivitySync(db.sql, { sourceId: "h-1", destination: "garmin", destinationId: "4242", status: "sent", sourceVersion: "2026-12-02T08:00:00Z" });
    const insert = db.seen.at(-1) ?? "";
    expect(insert).toContain("INSERT INTO activity_sync_log");
    expect(insert).not.toContain("source_version");
  });
});
