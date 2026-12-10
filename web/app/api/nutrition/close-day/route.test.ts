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

  it("404s for a day that has no row, rather than reporting it closed", async () => {
    mockSql.mockResolvedValue([]);
    const res = await POST(req({ date: "2026-07-16" }));
    expect(res.status).toBe(404);
  });

  it("writes the target and burn the day's actuals give, and closes it as the user's", async () => {
    const writes: { text: string; values: unknown[] }[] = [];
    mockSql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = Array.isArray(strings) ? strings.join("?") : "";
      if (text.includes("FROM nutrition_day")) {
        return [{ status: "active", run_enabled: true, selected_workouts: ["Upper A"], plan: {}, deficit_used: 800,
          target_calories: 1600, target_protein: 150, target_fat: 60, manual_override: false }];
      }
      if (text.includes("total_steps")) return [{ total_steps: 10_000 }];
      if (text.includes("bmr_kilocalories")) return [{ bmr_kilocalories: 1700 }];
      if (text.includes("FROM weight_log")) return [{ date: "2026-07-15", weight_kg: 75, body_fat_pct: null }];
      if (text.includes("SUM(")) return [{ calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, distance_m: 0, steps: 0 }];
      if (text.includes("UPDATE nutrition_day")) writes.push({ text, values });
      return [];
    });
    const body = await (await POST(req({ date: "2026-07-16" }))).json();
    // 1700 BMR + 10000 steps at 75 kg (317 kcal), no run and no recorded workout, less 800.
    expect(body.reconciled).toMatchObject({ tdee: 2017, target: 1217, keptBecause: null });
    expect(writes).toHaveLength(1);
    expect(writes[0].values).toContain(1217);
    expect(writes[0].values).toContain("user");
  });

  describe("the deficit recomputed from the body-fat goal on a weigh-in day (#1276)", () => {
    /** Answers each statement by its text, and records the profile update. */
    function database(profile: Record<string, unknown>) {
      const updates: unknown[][] = [];
      mockSql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = Array.isArray(strings) ? strings.join("?") : "";
        if (text.includes("FROM nutrition_day")) return [{ status: "active", run_enabled: true, plan: {} }];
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
