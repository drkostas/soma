import { describe, expect, it } from "vitest";
import type { QueryFn } from "@/lib/db";
import { applyLogChange, parseLogChange } from "./log-restore";

describe("parseLogChange", () => {
  it("reads removed rows and the ids to remove", () => {
    expect(parseLogChange({ meals: [{ id: 4, calories: 500 }], remove_meals: [7, 8] })).toEqual({
      meals: [{ id: 4, calories: 500 }], drinks: [], removeMeals: [7, 8],
    });
  });

  it("refuses a row without an id, an id that is not a number, and a request for nothing", () => {
    expect(parseLogChange({ meals: [{ calories: 500 }] })).toBeNull();
    expect(parseLogChange({ remove_meals: ["7"] })).toBeNull();
    expect(parseLogChange({ meals: "all" })).toBeNull();
    expect(parseLogChange({ meals: [] })).toBeNull();
    expect(parseLogChange(null)).toBeNull();
  });
});

describe("applyLogChange", () => {
  it("removes the added meals before it puts the replaced ones back, and runs only what was asked", async () => {
    const texts: string[] = [];
    const sql = (async (s: TemplateStringsArray) => { texts.push(s.join("?")); return [{ id: 1 }]; }) as unknown as QueryFn;
    expect(await applyLogChange(sql, { meals: [{ id: 1 }], drinks: [], removeMeals: [2] })).toEqual({ meals: 1, drinks: 0, removed: 1 });
    expect(texts.map((t) => t.split(" ").slice(0, 3).join(" "))).toEqual(["DELETE FROM meal_log", "INSERT INTO meal_log"]);
  });
});
