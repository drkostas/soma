import { describe, expect, it } from "vitest";
import type { QueryFn } from "@/lib/db";
import { MAX_ESTIMATE_KCAL, parseDayEstimate, readDayEstimates } from "./day-estimate";

const TODAY = "2026-12-11";

describe("parseDayEstimate", () => {
  it("takes a date up to today and a whole number of kcal, with an optional note", () => {
    expect(parseDayEstimate({ date: "2026-12-10", kcal: 2400.4, note: "  pizza night " }, TODAY)).toEqual({
      ok: true,
      value: { date: "2026-12-10", kcal: 2400, note: "pizza night" },
    });
    expect(parseDayEstimate({ date: TODAY, kcal: "1800" }, TODAY)).toEqual({
      ok: true,
      value: { date: TODAY, kcal: 1800, note: null },
    });
  });

  it("takes zero and the largest amount, the ends of the range", () => {
    expect(parseDayEstimate({ date: TODAY, kcal: 0 }, TODAY).ok).toBe(true);
    expect(parseDayEstimate({ date: TODAY, kcal: MAX_ESTIMATE_KCAL }, TODAY).ok).toBe(true);
  });

  it("refuses a future date, a malformed date, a negative or too large amount and a missing one", () => {
    expect(parseDayEstimate({ date: "2026-12-12", kcal: 2000 }, TODAY)).toMatchObject({ ok: false });
    expect(parseDayEstimate({ date: "11/12/2026", kcal: 2000 }, TODAY)).toMatchObject({ ok: false });
    expect(parseDayEstimate({ date: TODAY, kcal: -1 }, TODAY)).toMatchObject({ ok: false });
    expect(parseDayEstimate({ date: TODAY, kcal: MAX_ESTIMATE_KCAL + 1 }, TODAY)).toMatchObject({ ok: false });
    expect(parseDayEstimate({ date: TODAY }, TODAY)).toMatchObject({ ok: false });
    expect(parseDayEstimate(null, TODAY)).toMatchObject({ ok: false });
  });

  it("cuts a long note to 300 characters", () => {
    const r = parseDayEstimate({ date: TODAY, kcal: 2000, note: "x".repeat(400) }, TODAY);
    expect(r.ok && r.value.note?.length).toBe(300);
  });
});

describe("readDayEstimates", () => {
  it("maps each date to its kcal", async () => {
    const sql = (async () => [
      { date: "2026-12-09", kcal: 2100 },
      { date: "2026-12-10", kcal: "2500" },
    ]) as unknown as QueryFn;
    const m = await readDayEstimates(sql, "2026-12-01", TODAY);
    expect([...m.entries()]).toEqual([
      ["2026-12-09", 2100],
      ["2026-12-10", 2500],
    ]);
  });

  it("is empty on a database without the table, and any other error still throws", async () => {
    const missing = (async () => {
      throw Object.assign(new Error('relation "day_estimate" does not exist'), { code: "42P01" });
    }) as unknown as QueryFn;
    expect((await readDayEstimates(missing, "2026-12-01", TODAY)).size).toBe(0);
    const broken = (async () => {
      throw Object.assign(new Error("password authentication failed"), { code: "28P01" });
    }) as unknown as QueryFn;
    await expect(readDayEstimates(broken, "2026-12-01", TODAY)).rejects.toThrow("password");
  });
});
