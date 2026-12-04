import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockSql } = vi.hoisted(() => ({ mockSql: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => mockSql }));

import { POST } from "./route";

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/nutrition/close-day", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => mockSql.mockReset());

describe("POST /api/nutrition/close-day", () => {
  it("400s when date is missing", async () => {
    const res = await POST(req({}));
    expect(res.status).toBe(400);
  });

  it("returns already_closed when the day is already closed", async () => {
    mockSql.mockResolvedValueOnce([{ status: "closed" }]); // the status pre-check
    const body = await (await POST(req({ date: "2026-07-16" }))).json();
    expect(body.status).toBe("already_closed");
  });

  describe("the deficit recomputed from the body-fat goal on a weigh-in day (#1276)", () => {
    /** Answers each statement by its text, and records the profile update. */
    function database(profile: Record<string, unknown>) {
      const updates: unknown[][] = [];
      mockSql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = Array.isArray(strings) ? strings.join("?") : "";
        if (text.includes("SUM(")) return [{ calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }];
        if (text.includes("FROM weight_log")) return [{ date: "2026-03-10", weight_kg: 80 }];
        if (text.includes("FROM nutrition_profile")) return [profile];
        if (text.includes("UPDATE nutrition_profile")) updates.push(values);
        return [];
      });
      return updates;
    }

    it("plans the goal's deficit when it is under the cap", async () => {
      // 80 kg at 25% to 15% by 9 Mar 2027 (364 days): 9.41 kg of fat, 199 kcal a day.
      const updates = database({ estimated_bf_pct: 25, target_bf_pct: 15, target_date: "2027-03-09", daily_deficit: 800 });
      await POST(req({ date: "2026-03-10" }));
      expect(updates).toHaveLength(1);
      const [weight, bf, deficit] = updates[0];
      expect([weight, bf, deficit]).toEqual([80, 25, 199]);
    });

    it("never writes a body fat it did not measure", async () => {
      const updates = database({ estimated_bf_pct: null, target_bf_pct: 15, target_date: "2027-03-09", daily_deficit: 800 });
      await POST(req({ date: "2026-03-10" }));
      expect(updates).toEqual([]);
    });
  });
});
