import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockSql } = vi.hoisted(() => ({ mockSql: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => mockSql }));
vi.mock("@/lib/request-tz", () => ({ todayForRequest: async () => "2026-12-23" }));

import { POST } from "./route";

beforeEach(() => { mockSql.mockReset(); });

describe("POST /api/nutrition/copy-day", () => {
  it("answers what it replaced and what it added, which is what an undo needs", async () => {
    let next = 40;
    mockSql.mockImplementation(async (q: TemplateStringsArray) => {
      const text = q.join("?");
      if (text.includes("FROM meal_log\n    WHERE date")) return [{ meal_slot: "lunch", items: [] }, { meal_slot: "dinner", items: [] }];
      if (text.includes("DELETE FROM meal_log")) return [{ row: { id: 7, meal_slot: "lunch" } }];
      if (text.includes("INSERT INTO meal_log")) return [{ id: ++next }];
      return [];
    });
    const r = await POST(new NextRequest("http://localhost/api/nutrition/copy-day", {
      method: "POST", body: JSON.stringify({ from_date: "2026-12-22", to_date: "2026-12-23" }),
    }));
    expect(await r.json()).toEqual({ copied: 2, added: [41, 42], replaced: [{ id: 7, meal_slot: "lunch" }] });
  });
});
