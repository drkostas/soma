import { describe, it, expect } from "vitest";
import { exerciseMappingOverview, hasCustomMapping, parseMappingInput } from "./exercise-mappings";

const wk = (...titles: string[]) => ({ exercises: titles.map((title) => ({ title })) });
const UNKNOWN_NAME = "Zorbing Machine Press";

describe("exerciseMappingOverview (#1278)", () => {
  it("lists every exercise, most used first, with the category it reaches Garmin as", () => {
    const o = exerciseMappingOverview([wk("Bench Press (Barbell)", UNKNOWN_NAME), wk("Bench Press (Barbell)")], {});
    expect(o.exercises).toEqual([
      { name: "Bench Press (Barbell)", count: 2, category: 0, categoryName: "Bench Press", custom: false },
      { name: UNKNOWN_NAME, count: 1, category: 65534, categoryName: "Unknown", custom: false },
    ]);
    expect(o.unmapped).toEqual([{ name: UNKNOWN_NAME, count: 1 }]);
    expect(o.otherMappings).toEqual([]);
  });

  it("a mapping of the user's decides the category and takes the name off the unmapped list", () => {
    const o = exerciseMappingOverview([wk(UNKNOWN_NAME, "Squat (Barbell)")], { [UNKNOWN_NAME]: [24, 0], "Old Move": [3, 0] });
    expect(o.exercises.find((e) => e.name === UNKNOWN_NAME)).toMatchObject({ category: 24, categoryName: "Shoulder Press", custom: true });
    expect(o.exercises.find((e) => e.name === "Squat (Barbell)")).toMatchObject({ category: 28, custom: false });
    expect(o.unmapped).toEqual([]);
    expect(o.otherMappings).toEqual([{ name: "Old Move", category: 3, categoryName: "Carry" }]);
  });
});

describe("hasCustomMapping", () => {
  it("a mapping saved under the exact name decides it, even when it agrees with the tables", () => {
    expect(hasCustomMapping("Squat (Barbell)", { "Squat (Barbell)": [28, 6] })).toBe(true);
  });

  it("a mapping under another spelling only counts where the tables do not know the name, as in the engine", () => {
    expect(hasCustomMapping("Squat (Barbell)", { "squat barbell": [0, 0] })).toBe(false);
    expect(hasCustomMapping(UNKNOWN_NAME, { "zorbing-machine press": [24, 0] })).toBe(true);
  });
});

describe("parseMappingInput", () => {
  it("accepts a name and one of Garmin's categories, with subcategory 0 by default", () => {
    expect(parseMappingInput({ hevy_name: "  Zorb  ", category: "24" })).toEqual({ name: "Zorb", category: 24, subcategory: 0 });
    expect(parseMappingInput({ hevy_name: "Zorb", category: 65534, subcategory: 3 })).toEqual({ name: "Zorb", category: 65534, subcategory: 3 });
  });

  it("refuses a missing name, a category Garmin does not have, or a bad subcategory", () => {
    expect(parseMappingInput({ category: 1 })).toEqual({ error: "hevy_name is required" });
    expect(parseMappingInput({ hevy_name: "Zorb", category: 45 })).toEqual({ error: "category must be one of Garmin's exercise categories" });
    expect("error" in parseMappingInput({ hevy_name: "Zorb", category: 1, subcategory: -1 })).toBe(true);
    expect("error" in parseMappingInput(null)).toBe(true);
    expect("error" in parseMappingInput({ hevy_name: "x".repeat(201), category: 1 })).toBe(true);
  });
});
