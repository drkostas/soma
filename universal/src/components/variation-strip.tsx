import { Pressable, View } from "react-native";
import { Text } from "soma-style";
import { MAX_VARIATIONS, budgetDelta, variationName, variationTotals, type BudgetStatus, type PortionMacros, type VariationSet } from "macro-engine-core";

const DELTA_COLOR: Record<BudgetStatus, string> = { on: "#6ad4a0", over: "#e0a458", under: "#8aa0ac" };

/**
 * Side-by-side versions of the meal being composed (#1293), the app's side of the web's strip. With
 * one version there is only the button that starts a comparison. With more, each has a row with its
 * totals and its distance from the meal's budget, and the one tapped is edited and logged. The rules
 * are macro-engine-core's (meal-variations).
 */
export function VariationStrip<P extends PortionMacros>({ set, budgetKcal, nameOf, onSwitch, onAdd, onRemove }: {
  set: VariationSet<P>;
  /** The kcal left for this meal, or null when the slot has no budget. */
  budgetKcal: number | null;
  nameOf: (p: P) => string;
  onSwitch: (id: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  const { variations, activeId } = set;
  const add = (label: string) => (
    <Pressable testID="variation-add" onPress={onAdd} hitSlop={8} accessibilityRole="button">
      <Text variant="micro" className="text-teal">{label}</Text>
    </Pressable>
  );
  if (variations.length < 2) return add("+ Compare with another version");
  return (
    <View className="gap-1.5" testID="variation-strip">
      <Text variant="micro" className="text-text-muted">
        Versions of this meal{budgetKcal != null ? `, budget ${Math.round(budgetKcal)} kcal` : ""}
      </Text>
      {variations.map((v, i) => {
        const active = v.id === activeId;
        const t = variationTotals(v.portions);
        const delta = budgetKcal != null ? budgetDelta(t.calories, budgetKcal) : null;
        const name = variationName(v, i, nameOf);
        return (
          <View key={v.id} className={`flex-row items-center rounded-md border ${active ? "border-teal" : "border-border-subtle"}`}>
            <Pressable
              testID={`variation-${v.id}`}
              onPress={() => onSwitch(v.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className="flex-1 flex-row items-center gap-2 px-3 py-2"
            >
              <View className="flex-1">
                <Text variant="caption" className={active ? "text-teal" : "text-text"} numberOfLines={1}>{name}</Text>
                <Text variant="micro" className="text-text-muted tabular-nums">P{t.protein} C{t.carbs} F{t.fat}</Text>
              </View>
              <Text variant="caption" className="tabular-nums text-text">{t.calories} kcal</Text>
              {delta ? <Text variant="micro" className="tabular-nums" style={{ color: DELTA_COLOR[delta.status] }}>{delta.label}</Text> : null}
            </Pressable>
            <Pressable testID={`variation-remove-${v.id}`} onPress={() => onRemove(v.id)} hitSlop={6} accessibilityLabel={`Remove ${name}`} className="px-3 py-2">
              <Text variant="caption" className="text-text-muted">✕</Text>
            </Pressable>
          </View>
        );
      })}
      {variations.length < MAX_VARIATIONS ? add("+ Add a version") : null}
    </View>
  );
}
