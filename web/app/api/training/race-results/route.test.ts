/**
 * The race-results route stores what acceptRaceResult accepts, derives each VDOT on the way out,
 * and treats a database without the race_result table as one with no races (#1285).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vdotFromRace } from "banister";

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  calls: [] as { q: string; values: unknown[] }[],
  missingTable: false,
}));

vi.mock("@/lib/db", () => ({
  getDb: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?");
    h.calls.push({ q, values });
    if (h.missingTable) return Promise.reject(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    if (q.includes("INSERT INTO race_result")) {
      const [race_date, distance_m, time_seconds, name] = values;
      return Promise.resolve([{ id: 7, race_date, distance_m: String(distance_m), time_seconds: String(time_seconds), name }]);
    }
    if (q.includes("DELETE FROM race_result")) {
      return Promise.resolve(values[0] === 7 ? [{ id: 7 }] : []);
    }
    return Promise.resolve(h.rows);
  },
}));
vi.mock("@/lib/request-tz", () => ({ todayForRequest: async () => "2026-12-05" }));

import { DELETE, GET, POST } from "./route";
import { NextRequest } from "next/server";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/training/race-results", { method: "POST", body: JSON.stringify(body) }));
const del = (id: string) =>
  DELETE(new NextRequest(`http://localhost/api/training/race-results?id=${id}`, { method: "DELETE" }));

beforeEach(() => {
  h.rows = [];
  h.calls = [];
  h.missingTable = false;
});

describe("POST /api/training/race-results", () => {
  it("stores an accepted race and answers with its VDOT", async () => {
    const res = await post({ date: "2026-04-12", distance: "half", time: "1:43:27", name: "Spring half" });
    expect(res.status).toBe(201);
    const { result } = await res.json();
    expect(result).toMatchObject({ id: 7, date: "2026-04-12", distanceM: 21097.5, distanceLabel: "Half marathon", timeSeconds: 6207, name: "Spring half" });
    expect(result.vdot).toBe(Math.round(vdotFromRace(21097.5, 6207) * 10) / 10);
    const insert = h.calls.find((c) => c.q.includes("INSERT INTO race_result"));
    expect(insert?.values).toEqual(["2026-04-12", 21097.5, 6207, "Spring half"]);
  });

  it("refuses what acceptRaceResult refuses, with its words, and stores nothing", async () => {
    const res = await post({ date: "2026-12-06", distance: "5k", time: "22:00" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("The race day is in the future.");
    expect(h.calls).toHaveLength(0);
  });

  it("refuses a body that is not JSON", async () => {
    const res = await POST(new NextRequest("http://localhost/api/training/race-results", { method: "POST", body: "nope" }));
    expect(res.status).toBe(400);
  });

  it("says so when the table is missing", async () => {
    h.missingTable = true;
    expect((await post({ date: "2026-04-12", distance: "5k", time: "22:00" })).status).toBe(503);
  });
});

describe("GET /api/training/race-results", () => {
  it("derives each VDOT from the stored distance and time", async () => {
    h.rows = [{ id: 3, race_date: "2026-06-07", distance_m: "10000", time_seconds: "2481", name: null }];
    const { results } = await (await GET()).json();
    expect(results).toEqual([
      { id: 3, date: "2026-06-07", distanceM: 10000, distanceLabel: "10K", timeSeconds: 2481, name: null, vdot: Math.round(vdotFromRace(10000, 2481) * 10) / 10 },
    ]);
  });

  it("gives no races on a database without the table", async () => {
    h.missingTable = true;
    const body = await (await GET()).json();
    expect(body.results).toEqual([]);
  });
});

describe("DELETE /api/training/race-results", () => {
  it("removes a race by id", async () => {
    const res = await del("7");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 7 });
  });

  it("answers 404 for an unknown id and 400 for no id", async () => {
    expect((await del("8")).status).toBe(404);
    expect((await del("x")).status).toBe(400);
  });
});
