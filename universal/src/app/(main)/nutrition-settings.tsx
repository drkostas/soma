import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Text, Button } from "soma-style";
import { NutritionSettings } from "../../components/nutrition-settings";
import { ReminderSettings } from "../../components/reminder-settings";

/** Nutrition settings (#1375), the app's side of the web's Settings tab. Opened from More. */
export default function NutritionSettingsScreen() {
  const router = useRouter();
  return (
    <ScrollView className="flex-1 bg-base" contentContainerClassName="items-center px-5 py-6" keyboardShouldPersistTaps="handled">
      <View className="w-full max-w-2xl gap-4">
        <View className="gap-1">
          <Text variant="headline">Nutrition settings</Text>
          <Text variant="caption" className="text-text-secondary">What the daily targets are worked out from, and when to be reminded</Text>
        </View>
        <NutritionSettings />
        <ReminderSettings />
        <Button testID="tour-start" label="Take the tour of the Food screen" variant="ghost" size="sm" className="self-start" onPress={() => router.navigate("/nutrition?tour=1")} />
      </View>
    </ScrollView>
  );
}
