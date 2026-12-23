import { useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "soma-style";
import { logMealAgain, type RecentMeal } from "../lib/api";

/**
 * The meals eaten lately in this slot (#1293), the most frequent first, the app's side of the web's
 * rows. One tap logs the meal again with the same foods and portions.
 */
export function RecentMeals({ meals, date, slot, limit, onLogged }: {
  meals: RecentMeal[];
  date: string;
  slot: string;
  limit: number;
  /** The new meal's id and name. */
  onLogged: (id: number, name: string) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  if (meals.length === 0) return null;

  const again = async (m: RecentMeal) => {
    setBusy(m.id);
    setFailed(false);
    const id = await logMealAgain(m.id, date, slot);
    setBusy(null);
    if (id != null) onLogged(id, m.name); else setFailed(true);
  };

  return (
    <View className="gap-1" testID={`recent-${slot}`}>
      <Text variant="micro" className="text-text-muted">Recent, tap to log again</Text>
      {meals.slice(0, limit).map((m) => (
        <Pressable
          key={m.id}
          testID={`recent-meal-${m.id}`}
          accessibilityRole="button"
          disabled={busy != null}
          onPress={() => void again(m)}
          className="flex-row items-center gap-2 rounded-md border border-border-subtle px-3 py-2"
        >
          <View className="flex-1">
            <Text variant="caption" className="text-text" numberOfLines={2}>{m.name}</Text>
            <Text variant="micro" className="text-text-muted tabular-nums">
              P{m.protein} C{m.carbs} F{m.fat}{m.count > 1 ? ` · eaten ${m.count} times` : ""}
            </Text>
          </View>
          <Text variant="caption" className="tabular-nums text-text">{busy === m.id ? "Logging…" : `${m.calories} kcal`}</Text>
        </Pressable>
      ))}
      {failed ? <Text variant="micro" className="!text-danger">Could not log it. Try again.</Text> : null}
    </View>
  );
}
