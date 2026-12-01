import { describe, it, expect, vi } from "vitest";
import { ensureTable, type Db } from "../src/db";
import { loadSession } from "../src/strava-web";

/**
 * A bootstrap that is refused on every run is an ERROR in the server's log on
 * every run (soma#1260), although the run itself succeeds. So `ensureTable`
 * asks whether the table is there before it sends any DDL, and a table that
 * exists costs one read and no refused statement.
 */

const DDL = "CREATE TABLE IF NOT EXISTS widgets (id INT PRIMARY KEY)";

/** A Db whose statements are answered by `answer`, recording what it was asked. */
function fakeDb(answer: (sql: string, params: unknown[]) => Promise<{ rows: any[]; rowCount: number }>): Db & { sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    query: async (text: string, params: unknown[] = []) => {
      sql.push(text.replace(/\s+/g, " ").trim());
      return answer(text, params);
    },
    end: async () => {},
  };
}

/** Answers the existence check as Postgres would for a database that has exactly `tables`. */
function catalog(tables: string[], onCreate: () => Promise<{ rows: any[]; rowCount: number }> = async () => ({ rows: [], rowCount: 0 })) {
  return async (sql: string, params: unknown[]) => {
    if (sql.includes("to_regclass")) {
      const name = String(params[0]);
      return { rows: [{ t: tables.includes(name) ? name : null }], rowCount: 1 };
    }
    if (sql.startsWith("CREATE TABLE")) return onCreate();
    return { rows: [], rowCount: 0 };
  };
}

function denied(): Error {
  return Object.assign(new Error("permission denied for schema public"), { code: "42501" });
}

describe("ensureTable", () => {
  it("sends no CREATE when the table already exists", async () => {
    const db = fakeDb(catalog(["widgets"]));
    await ensureTable(db, "widgets", DDL, "widgets");
    expect(db.sql.some((s) => s.startsWith("CREATE"))).toBe(false);
  });

  it("asks about the table it was given, as a parameter", async () => {
    const seen: unknown[][] = [];
    const db = fakeDb(async (sql, params) => {
      seen.push(params);
      return catalog(["widgets"])(sql, params);
    });
    await ensureTable(db, "widgets", DDL, "widgets");
    expect(seen[0]).toEqual(["widgets"]);
  });

  it("still creates the table on a fresh database", async () => {
    const db = fakeDb(catalog([]));
    await ensureTable(db, "widgets", DDL, "widgets");
    expect(db.sql).toContain(DDL);
  });

  it("tolerates a refused CREATE on a fresh database, and warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb(catalog([], async () => { throw denied(); }));
    await expect(ensureTable(db, "widgets", DDL, "widgets")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("rethrows a failed existence check rather than guessing", async () => {
    // An outage on the read must not turn into a CREATE or a silent skip.
    const db = fakeDb(async (sql) => {
      if (sql.includes("to_regclass")) throw Object.assign(new Error("connection terminated"), { code: "57P01" });
      return { rows: [], rowCount: 0 };
    });
    await expect(ensureTable(db, "widgets", DDL, "widgets")).rejects.toThrow("connection terminated");
    expect(db.sql.some((s) => s.startsWith("CREATE"))).toBe(false);
  });
});

describe("loadSession on a database that has the session table", () => {
  it("reads the session without sending a CREATE", async () => {
    const db = fakeDb(catalog(["strava_web_session"]));
    await loadSession(db);
    expect(db.sql.some((s) => s.startsWith("CREATE"))).toBe(false);
    expect(db.sql.some((s) => s.startsWith("SELECT cookies"))).toBe(true);
  });
});
