import { Pressable, View } from "react-native";
import { Text } from "soma-style";
import type { useUndo } from "../lib/use-undo";

/** The actions that can be taken back, newest first, over the bottom of the screen, or in place inside a dialog (#1375). */
export function UndoBar({ undo, inline }: { undo: ReturnType<typeof useUndo>; inline?: boolean }) {
  const { entries, failed } = undo;
  if (entries.length === 0 && !failed) return null;
  const row = "w-full max-w-md flex-row items-center gap-3 rounded-lg border border-border-subtle bg-surface-elevated px-4 py-3";
  return (
    <View className={inline ? "mb-3 gap-2" : "absolute inset-x-4 bottom-4 items-center gap-2"} style={{ pointerEvents: "box-none" }} accessibilityLiveRegion="polite" testID="undo-bar">
      {failed ? (
        <View className={row}>
          <Text variant="caption" className="flex-1 !text-danger">{failed}</Text>
          <Pressable onPress={undo.clearFailed} hitSlop={10} accessibilityLabel="Dismiss"><Text variant="caption" className="text-text-muted">✕</Text></Pressable>
        </View>
      ) : null}
      {entries.map((e) => (
        <View key={e.id} className={row}>
          <Text variant="caption" className="flex-1 text-text" numberOfLines={1}>{e.label}</Text>
          <Pressable testID={`undo-${e.id}`} onPress={() => void undo.undo(e.id)} hitSlop={10} accessibilityRole="button"><Text variant="caption" className="font-semibold !text-teal">Undo</Text></Pressable>
          <Pressable onPress={() => undo.dismiss(e.id)} hitSlop={10} accessibilityLabel={`Dismiss "${e.label}"`}><Text variant="caption" className="text-text-muted">✕</Text></Pressable>
        </View>
      ))}
    </View>
  );
}
