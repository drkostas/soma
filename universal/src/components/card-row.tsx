import { View } from "react-native";
import { Text } from "soma-style";

/** The amber the nutrition cards use for a warning or a refusal, as the web cards' amber-500. */
export const WARN_COLOR = "#e0a458";

/** A label on the left and its value on the right, the line the phase 6 cards (#1344) are built of. */
export function CardRow({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <Text variant="caption" className="flex-1 text-text-secondary">{label}</Text>
      <Text variant="caption" className="tabular-nums text-right text-text" style={{ flexShrink: 1 }} testID={testID}>{value}</Text>
    </View>
  );
}

/** A refusal or a failed read, in amber. */
export function CardError({ text }: { text: string | null }) {
  if (!text) return null;
  return <Text variant="micro" accessibilityRole="alert" style={{ color: WARN_COLOR }}>{text}</Text>;
}
