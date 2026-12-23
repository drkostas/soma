import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockSql } = vi.hoisted(() => ({ mockSql: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => mockSql }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/nutrition/ingredients/favourite", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => mockSql.mockReset());

describe("POST /api/nutrition/ingredients/favourite", () => {
  it("sets the mark to the value sent", async () => {
    mockSql.mockResolvedValue([{ id: "oats", is_favorite: true }]);
    const r = await post({ id: "oats", favourite: true });
    expect(await r.json()).toEqual({ id: "oats", favourite: true });
    expect(mockSql.mock.calls[0].slice(1)).toEqual([true, "oats"]);
  });

  it("answers 404 for an ingredient that is not in the catalog", async () => {
    mockSql.mockResolvedValue([]);
    expect((await post({ id: "nope", favourite: true })).status).toBe(404);
  });

  it("refuses a value that is not true or false, without touching the database", async () => {
    expect((await post({ id: "oats", favourite: "yes" })).status).toBe(400);
    expect((await post({ favourite: true })).status).toBe(400);
    expect(mockSql).not.toHaveBeenCalled();
  });
});
