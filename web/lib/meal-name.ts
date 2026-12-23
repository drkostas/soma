import type { MealItem } from "@/lib/meal-types";

/** Generate a readable name from meal items, e.g. "Salmon, Broccoli & Yogurt" */
export function autoMealName(items: MealItem[]): string {
  if (!items || items.length === 0) return "Custom meal";
  // Sort by food type priority (solids first, supplements last), then by calories
  const namePriority = (id: string) => {
    const s = (id || "").toLowerCase();
    if (/whey|protein_powder|creatine|supplement|flax/.test(s)) return 3;
    if (/milk|water|juice|yogurt/.test(s)) return 2;
    return 1;
  };
  const sorted = [...items].sort((a, b) => {
    const pa = namePriority(a.ingredient_id || a.name || "");
    const pb = namePriority(b.ingredient_id || b.name || "");
    if (pa !== pb) return pa - pb;
    return (b.calories || 0) - (a.calories || 0);
  });
  const top = sorted.slice(0, 3);
  const names = top.map((item) => {
    // Use name field if present, otherwise prettify ingredient_id
    const raw = item.name || item.ingredient_id || "";
    return raw
      .replace(/_raw$/, "")
      .replace(/_(dry|whole)$/i, "")
      .replace(/_\d+pct$/i, "")
      .replace(/^protein_powder_whey$/, "whey")
      .replace(/^greek_yogurt.*/, "yogurt")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c: string) => c.toUpperCase())
      .trim();
  });
  if (names.length <= 1) return names[0] || "Custom meal";
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]}, ${names[1]} & ${names[2]}`;
}
