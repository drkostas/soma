import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockSql } = vi.hoisted(() => ({ mockSql: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => mockSql }));
vi.mock("@/lib/request-tz", () => ({ todayForRequest: async () => "2026-12-23" }));

import { GET, PATCH } from "./route";

const patch = async (body: unknown) => {
  const r = await PATCH(new NextRequest("http://localhost/api/nutrition/reminders", { method: "PATCH", body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const lunch = (list: { id: string }[]) => list.find((r) => r.id === "lunch");
const writes = () => mockSql.mock.calls.filter((c) => (c[0] as string[]).join("?").includes("UPDATE"));

/** A profile whose stored reminders are `saved`, or no profile. */
function profile(...rows: { saved: unknown }[]) {
  mockSql.mockImplementation(async (q: TemplateStringsArray) => (q.join("?").includes("nutrition_profile p") ? rows : []));
}

beforeEach(() => { mockSql.mockReset(); });

describe("/api/nutrition/reminders", () => {
  it("answers every reminder, off, when nothing is stored or the column is missing", async () => {
    profile({ saved: null });
    const { reminders } = await (await GET()).json();
    expect(reminders.length).toBeGreaterThan(3);
    expect(reminders.some((r: { enabled: boolean }) => r.enabled)).toBe(false);
  });

  it("says what is already done today, so the phone does not ask for it", async () => {
    mockSql.mockImplementation(async (q: TemplateStringsArray) => {
      const text = q.join("?");
      if (text.includes("meal_log")) return [{ meal_slot: "breakfast" }];
      if (text.includes("nutrition_day")) return [{ status: "closed", skipped_slots: ["lunch"] }];
      if (text.includes("weight_log")) return [{ "?column?": 1 }];
      return [{ saved: [] }];
    });
    expect((await (await GET()).json()).done_today).toEqual(["breakfast", "lunch", "weigh_in", "close_day"]);
  });

  it("changes the one it is told and keeps the others", async () => {
    profile({ saved: [{ id: "dinner", time: "20:00", enabled: true }] });
    const r = await patch({ changes: [{ id: "lunch", time: "9:05", enabled: true }] });
    expect(lunch(r.body.reminders)).toMatchObject({ time: "09:05", enabled: true });
    const saved = JSON.parse(writes()[0][1] as string);
    expect(saved).toContainEqual({ id: "dinner", time: "20:00", enabled: true });
    expect(saved).toContainEqual({ id: "lunch", time: "09:05", enabled: true });
  });

  it("stores nothing for a time that is no time of day, or before the setup", async () => {
    profile({ saved: [] });
    expect((await patch({ changes: [{ id: "lunch", time: "25:00" }] })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    profile();
    expect((await patch({ changes: [] })).status).toBe(404);
    expect(writes()).toHaveLength(0);
  });
});
