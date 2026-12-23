/** The demo's food: generic ingredients (USDA reference values), a few meals made of them, and what is eaten on a day. */
import { chance, dayOf, deficitOn } from "./athlete";

/** id, name, category, then per 100 g: kcal, protein, carbs, fat, fiber. */
export const FOODS: ReadonlyArray<readonly [string, string, string, number, number, number, number, number]> = [
  ["oats_dry", "Oats (dry)", "carbs", 379, 13.2, 67.7, 6.5, 10.1],
  ["greek_yogurt_2pct", "Greek Yogurt 2%", "dairy", 73, 9.9, 3.9, 1.9, 0],
  ["banana", "Banana", "fruit", 89, 1.1, 22.8, 0.3, 2.6],
  ["frozen_mixed_berries", "Frozen Mixed Berries", "fruit", 50, 0.7, 12, 0.3, 3],
  ["honey", "Honey", "carbs", 304, 0.3, 82.4, 0, 0.2],
  ["eggs_whole", "Whole Egg", "protein", 143, 12.6, 0.7, 9.5, 0],
  ["egg_whites_carton", "Egg Whites (carton)", "protein", 52, 10.9, 0.7, 0.2, 0],
  ["bread_whole_wheat", "Bread (whole wheat)", "carbs", 247, 13, 41, 3.4, 6],
  ["protein_powder_whey", "Protein Powder (whey)", "protein", 400, 80, 8, 6, 0],
  ["milk_2pct", "Milk 2%", "dairy", 50, 3.3, 4.8, 2, 0],
  ["chicken_breast_raw", "Chicken Breast (raw)", "protein", 120, 22.5, 0, 2.6, 0],
  ["chicken_thigh_raw", "Chicken Thigh (raw)", "protein", 121, 19.7, 0, 4.1, 0],
  ["white_rice_raw", "White Rice (raw)", "carbs", 365, 7.1, 80, 0.7, 1.3],
  ["sweet_potato_raw", "Sweet Potato (raw)", "carbs", 86, 1.6, 20.1, 0.1, 3],
  ["pasta_dry", "Pasta (dry)", "carbs", 371, 13, 74.7, 1.5, 3.2],
  ["lentils_cooked", "Lentils (cooked)", "protein", 116, 9, 20.1, 0.4, 7.9],
  ["salmon_raw", "Salmon (raw)", "protein", 208, 20.4, 0, 13.4, 0],
  ["cod_raw", "Cod (raw)", "protein", 82, 17.8, 0, 0.7, 0],
  ["ground_beef_lean_raw", "Ground Beef 95% (raw)", "protein", 131, 21.4, 0, 5, 0],
  ["cottage_cheese_2pct", "Cottage Cheese 2%", "dairy", 81, 10.4, 4.8, 2.3, 0],
  ["feta", "Feta", "dairy", 265, 14.2, 3.9, 21.5, 0],
  ["olive_oil", "Olive Oil", "fat", 884, 0, 0, 100, 0],
  ["peanut_butter", "Peanut Butter", "fat", 588, 25, 20, 50, 6],
  ["almonds", "Almonds", "fat", 579, 21.2, 21.6, 49.9, 12.5],
  ["avocado", "Avocado", "fat", 160, 2, 8.5, 14.7, 6.7],
  ["broccoli_raw", "Broccoli (raw)", "vegetables", 34, 2.8, 6.6, 0.4, 2.6],
  ["spinach", "Spinach", "vegetables", 23, 2.9, 3.6, 0.4, 2.2],
  ["cherry_tomatoes", "Cherry Tomatoes", "vegetables", 18, 0.9, 3.9, 0.2, 1.2],
  ["cucumber", "Cucumber", "vegetables", 15, 0.7, 3.6, 0.1, 0.5],
];
export const RAW = new Set(["chicken_breast_raw", "chicken_thigh_raw", "white_rice_raw", "sweet_potato_raw", "pasta_dry", "salmon_raw", "cod_raw", "ground_beef_lean_raw"]);

export type Slot = "breakfast" | "lunch" | "dinner" | "pre_sleep";
export interface Recipe { id: string; name: string; slot: Slot; items: Array<[string, number]> }
export const RECIPES: readonly Recipe[] = [
  { id: "demo_oats", name: "Oats, yogurt and berries", slot: "breakfast", items: [["oats_dry", 70], ["greek_yogurt_2pct", 200], ["frozen_mixed_berries", 100], ["protein_powder_whey", 25], ["honey", 10]] },
  { id: "demo_eggs", name: "Eggs on toast", slot: "breakfast", items: [["eggs_whole", 110], ["egg_whites_carton", 150], ["bread_whole_wheat", 90], ["cherry_tomatoes", 100], ["olive_oil", 5]] },
  { id: "demo_shake", name: "Banana shake", slot: "breakfast", items: [["milk_2pct", 300], ["banana", 120], ["protein_powder_whey", 35], ["oats_dry", 40], ["peanut_butter", 15]] },
  { id: "demo_chicken_rice", name: "Chicken, rice and broccoli", slot: "lunch", items: [["chicken_breast_raw", 220], ["white_rice_raw", 90], ["broccoli_raw", 150], ["olive_oil", 10]] },
  { id: "demo_lentils", name: "Lentil salad with feta", slot: "lunch", items: [["lentils_cooked", 300], ["feta", 45], ["spinach", 60], ["cucumber", 100], ["chicken_breast_raw", 130], ["olive_oil", 8]] },
  { id: "demo_pasta", name: "Pasta with beef and tomato", slot: "lunch", items: [["pasta_dry", 95], ["ground_beef_lean_raw", 190], ["cherry_tomatoes", 200], ["spinach", 50], ["olive_oil", 5]] },
  { id: "demo_salmon", name: "Salmon and sweet potato", slot: "dinner", items: [["salmon_raw", 180], ["sweet_potato_raw", 320], ["broccoli_raw", 150], ["olive_oil", 4]] },
  { id: "demo_thighs", name: "Chicken thighs and rice", slot: "dinner", items: [["chicken_thigh_raw", 250], ["white_rice_raw", 85], ["cucumber", 100], ["avocado", 50]] },
  { id: "demo_cod", name: "Cod, potatoes and greens", slot: "dinner", items: [["cod_raw", 280], ["sweet_potato_raw", 350], ["spinach", 100], ["olive_oil", 14]] },
  { id: "demo_cottage", name: "Cottage cheese and almonds", slot: "pre_sleep", items: [["cottage_cheese_2pct", 250], ["almonds", 15], ["frozen_mixed_berries", 80]] },
  { id: "demo_yogurt", name: "Yogurt, whey and honey", slot: "pre_sleep", items: [["greek_yogurt_2pct", 250], ["protein_powder_whey", 15], ["honey", 10]] },
];
export const SHARE: Record<Slot, number> = { breakfast: 0.25, lunch: 0.33, dinner: 0.31, pre_sleep: 0.11 };
export const AT: Record<Slot, string> = { breakfast: "08:10", lunch: "13:20", dinner: "19:45", pre_sleep: "22:10" };

export interface MealItem { ingredient_id: string; name: string; grams: number; calories: number; protein: number; carbs: number; fat: number; fiber: number }
const one = (x: number) => Math.round(x * 10) / 10;
const byId = new Map(FOODS.map((f) => [f[0], f]));

export function weigh(id: string, grams: number): MealItem {
  const f = byId.get(id);
  if (!f) throw new Error(`no food ${id}`);
  const k = grams / 100;
  return { ingredient_id: id, name: f[1], grams, calories: one(f[3] * k), protein: one(f[4] * k), carbs: one(f[5] * k), fat: one(f[6] * k), fiber: one(f[7] * k) };
}
export function sum(items: readonly MealItem[]): Omit<MealItem, "ingredient_id" | "name" | "grams"> {
  const total = (k: "calories" | "protein" | "carbs" | "fat" | "fiber") => Math.round(items.reduce((s, i) => s + i[k], 0));
  return { calories: total("calories"), protein: total("protein"), carbs: total("carbs"), fat: total("fat"), fiber: total("fiber") };
}

/**
 * What was eaten in one slot of a day. Its size follows the day's burn less the planned deficit, so
 * the weight on the scale and the food in the log tell the same story.
 */
export function mealOn(iso: string, slot: Slot): { recipe: Recipe; items: MealItem[] } {
  const options = RECIPES.filter((r) => r.slot === slot);
  const recipe = options[Math.floor(chance(`meal:${iso}:${slot}`) * options.length)];
  const eatenKcal = (dayOf(iso).total - deficitOn(iso)) * (0.95 + 0.1 * chance(`appetite:${iso}`));
  const base = sum(recipe.items.map(([id, g]) => weigh(id, g))).calories;
  const factor = (eatenKcal * SHARE[slot]) / base;
  return { recipe, items: recipe.items.map(([id, g]) => weigh(id, Math.max(5, Math.round((g * factor) / 5) * 5))) };
}
