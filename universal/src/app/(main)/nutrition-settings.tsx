import { ScrollView, View } from "react-native";
import { Text } from "soma-style";
import { NutritionSettings } from "../../components/nutrition-settings";

/** Nutrition settings (#1375), the app's side of the web's Settings tab. Opened from More. */
export default function NutritionSettingsScreen() {
  return (
    <ScrollView className="flex-1 bg-base" contentContainerClassName="items-center px-5 py-6" keyboardShouldPersistTaps="handled">
      <View className="w-full max-w-2xl gap-4">
        <View className="gap-1">
          <Text variant="headline">Nutrition settings</Text>
          <Text variant="caption" className="text-text-secondary">What the daily targets are worked out from</Text>
        </View>
        <NutritionSettings />
      </View>
    </ScrollView>
  );
}
