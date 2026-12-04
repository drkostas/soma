import { describe, it, expect } from "vitest";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";
import { deleteDuplicateActivity } from "./duplicate-delete";

const client = {} as GarminClient;

/** A query function that records each statement and answers with `rows`. */
function fakeSql(rows: unknown[]) {
  const statements: string[] = [];
  const sql = (async (strings: TemplateStringsArray) => {
    statements.push(strings.join("?"));
    return rows;
  }) as unknown as QueryFn;
  return { sql, statements };
}

describe("deleteDuplicateActivity (#1265)", () => {
  it("deletes on Garmin first, then the local rows", async () => {
    const order: string[] = [];
    const { sql, statements } = fakeSql([{ activity_id: 7 }, { activity_id: 7 }]);
    const out = await deleteDuplicateActivity(sql, client, 7, async (_c, id) => {
      order.push(`garmin ${id}`);
      expect(statements).toHaveLength(0);
    });
    expect(order).toEqual(["garmin 7"]);
    expect(statements[0]).toContain("DELETE FROM garmin_activity_raw");
    expect(statements[1]).toContain("DELETE FROM training_load");
    expect(out).toEqual({ garminDeleted: true, alreadyGone: false, dbRowsDeleted: 2, error: null });
  });

  it("treats a 404 as already gone and still removes the local rows", async () => {
    const { sql, statements } = fakeSql([{ activity_id: 7 }]);
    const out = await deleteDuplicateActivity(sql, client, 7, async () => {
      throw new Error("delete activity 7 → 404");
    });
    expect(statements).toHaveLength(2);
    expect(out).toMatchObject({ garminDeleted: true, alreadyGone: true, dbRowsDeleted: 1 });
  });

  it("⛔ keeps the local rows when Garmin refuses, so the pair stays listed", async () => {
    const { sql, statements } = fakeSql([]);
    const out = await deleteDuplicateActivity(sql, client, 7, async () => {
      throw new Error("delete activity 7 → 500");
    });
    expect(statements).toHaveLength(0);
    expect(out).toEqual({ garminDeleted: false, alreadyGone: false, dbRowsDeleted: 0, error: "delete activity 7 → 500" });
  });
});
