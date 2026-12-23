import { describe, expect, it } from "vitest";
import type { QueryFn } from "@/lib/db";
import { logAgain, readRecentMeals } from "./recent-meals";

const TODAY = "2026-12-23";
const meal = (id: number, date: string, over: Record<string, unknown> = {}) => ({
  id, date, meal_slot: "lunch", items: [{ ingredient_id: "rice_dry", grams: 100, calories: 360 }, { ingredient_id: "chicken_raw", grams: 200, calories: 240 }],
  calories: 600, protein: 53, carbs: 79, fat: 6, fiber: 1, logged_at: `${date}T12:00:00Z`, planned: false,
  preset_meal_id: null, portion_multiplier: null, ...over,
});

/** Answers each query by the table it names, and keeps the text and the values of all of them. */
function fakeDb(answers: Record<string, unknown[] | Error>) {
  const calls: { text: string; values: unknown[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    calls.push({ text, values });
    const hit = Object.entries(answers).find(([k]) => text.includes(k))?.[1] ?? [];
    if (hit instanceof Error) throw hit;
    return hit;
  }) as unknown as QueryFn;
  return { sql, calls };
}

describe("readRecentMeals", () => {
  it("groups the same meal eaten twice, points at the latest and names it from the catalog", async () => {
    const { sql } = fakeDb({
      "FROM meal_log": [meal(1, "2026-12-20"), meal(2, "2026-12-22")],
      "FROM ingredients": [{ id: "rice_dry", name: "White rice" }, { id: "chicken_raw", name: "Chicken breast" }],
    });
    const slots = await readRecentMeals(sql, TODAY);
    expect(slots.lunch).toHaveLength(1);
    expect(slots.lunch[0]).toMatchObject({ id: 2, count: 2, lastDate: "2026-12-22", name: "White Rice & Chicken Breast", calories: 600 });
  });

  it("uses the preset's name when the meal came from one", async () => {
    const { sql } = fakeDb({
      "FROM meal_log": [meal(3, "2026-12-22", { preset_meal_id: "p1", items: [] })],
      "FROM preset_meals": [{ id: "p1", name: "Chicken bowl" }],
    });
    expect((await readRecentMeals(sql, TODAY)).lunch[0].name).toBe("Chicken bowl");
  });

  it("is empty on a database without the meal table", async () => {
    const { sql } = fakeDb({ "FROM meal_log": Object.assign(new Error('relation "meal_log" does not exist'), { code: "42P01" }) });
    expect(await readRecentMeals(sql, TODAY)).toEqual({});
  });
});

describe("logAgain", () => {
  it("copies the row in the database and answers the new id", async () => {
    const { sql, calls } = fakeDb({ "INSERT INTO meal_log": [{ id: 9 }] });
    expect(await logAgain(sql, 2, TODAY, "dinner", false)).toBe(9);
    expect(calls.at(-1)?.values).toEqual([TODAY, "dinner", false, 2]);
  });

  it("answers null when there is no such meal", async () => {
    expect(await logAgain(fakeDb({}).sql, 2, TODAY, "dinner", false)).toBeNull();
  });
});
