import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockSql } = vi.hoisted(() => ({ mockSql: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => mockSql }));

import { POST } from "./route";

const post = async (body: unknown) => {
  const r = await POST(new NextRequest("http://localhost/api/nutrition/skip-slot", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const statements = () => mockSql.mock.calls.map((c) => (c[0] as string[]).join("?")).join("\n");

/** A day whose skipped slots are `skipped`, with `meals` meals logged in the slot asked about. */
function day(skipped: string[], meals = 0) {
  mockSql.mockImplementation(async (q: TemplateStringsArray) => {
    const text = q.join("?");
    if (text.includes("SELECT skipped_slots")) return [{ skipped_slots: skipped }];
    if (text.includes("count(*)")) return [{ n: meals }];
    return [];
  });
}

beforeEach(() => { mockSql.mockReset(); });

describe("POST /api/nutrition/skip-slot", () => {
  it("changes to the other state when it is not told which", async () => {
    day(["lunch"]);
    expect((await post({ date: "2026-12-23", slot: "lunch" })).body).toEqual({ skipped: false, slot: "lunch" });
    expect(statements()).toContain("array_remove");
  });

  it("leaves a slot alone that is already as asked, so an undo sent twice does not reverse itself", async () => {
    day([]);
    expect((await post({ date: "2026-12-23", slot: "lunch", skipped: false })).body).toEqual({ skipped: false, slot: "lunch" });
    expect(statements()).not.toContain("UPDATE");
  });

  it("skips when asked to, and still refuses a slot with meals", async () => {
    day([]);
    expect((await post({ date: "2026-12-23", slot: "lunch", skipped: true })).body.skipped).toBe(true);
    day([], 1);
    expect((await post({ date: "2026-12-23", slot: "lunch", skipped: true })).status).toBe(409);
  });
});
