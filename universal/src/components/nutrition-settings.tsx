import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Input, Pill, PillGroup } from "soma-style";
import { PROFILE_SETTINGS, type ProfileSetting, type ProfileValue } from "macro-engine-core";
import { getNutritionProfile, saveNutritionSetting, type NutritionProfile } from "../lib/api";

const GROUPS: { title: string; keys: (keyof NutritionProfile)[] }[] = [
  { title: "Goal", keys: ["target_bf_pct", "target_date"] },
  { title: "Calories", keys: ["daily_deficit", "tdee_estimate"] },
  { title: "Body", keys: ["estimated_bf_pct", "height_cm", "sex"] },
];

/** The nutrition profile's settings (#1375), the app's side of the web's Settings tab. Each saves on its own. */
export function NutritionSettings() {
  const [values, setValues] = useState<NutritionProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    void getNutritionProfile().then((r) => {
      if (!alive) return;
      if (!r.ok) setError(r.error);
      else if (r.data.values) { setValues(r.data.values); setError(null); }
      else setError("There is no nutrition profile yet. The Nutrition screen sets one up.");
    });
    return () => { alive = false; };
  }, [attempt]);

  const save = async (key: keyof NutritionProfile, value: ProfileValue): Promise<string | null> => {
    const r = await saveNutritionSetting(key, value);
    if (!r.ok) return r.error;
    setValues(r.values);
    return null;
  };

  if (error) {
    return (
      <Card className="gap-2">
        <Text variant="caption" className="text-text-secondary">{error}</Text>
        <Button label="Try again" variant="secondary" size="sm" className="self-start" onPress={() => setAttempt((n) => n + 1)} />
      </Card>
    );
  }
  if (!values) return <Text variant="caption" className="text-text-muted">Loading the settings…</Text>;
  return (
    <View className="gap-4" testID="nutrition-settings">
      {GROUPS.map((g) => (
        <Card key={g.title} className="gap-4">
          <Text variant="eyebrow">{g.title}</Text>
          {g.keys.map((k) => (
            <SettingRow key={`${k}-${values[k] ?? ""}`} name={k} spec={PROFILE_SETTINGS[k]} value={values[k]} onSave={(v) => save(k, v)} />
          ))}
        </Card>
      ))}
      <Text variant="micro" className="text-text-muted">
        Weight follows your weigh-ins, the step goal and BMR come from Garmin, and protein, carbs and fat follow your body fat and the day&apos;s training, so they are not set here.
      </Text>
    </View>
  );
}

function SettingRow({ name, spec, value, onSave }: {
  name: string;
  spec: ProfileSetting;
  value: ProfileValue;
  onSave: (v: ProfileValue) => Promise<string | null>;
}) {
  const stored = value === null ? "" : String(value);
  const [draft, setDraft] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (next: string) => {
    setBusy(true);
    setError(await onSave(next.trim() === "" ? null : next.trim().replace(",", ".")));
    setBusy(false);
  };

  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="body" className="flex-1 text-text">{spec.label}</Text>
        {spec.kind === "choice" ? (
          <PillGroup>
            {spec.choices.map((c) => (
              <Pill key={c.value} label={c.label} active={stored === c.value} onPress={() => { if (!busy && stored !== c.value) void save(c.value); }} />
            ))}
          </PillGroup>
        ) : (
          <View className="flex-row items-center gap-2">
            <Input
              testID={`setting-${name}`}
              accessibilityLabel={spec.label}
              value={draft}
              onChangeText={(t) => { setDraft(t); setError(null); }}
              onSubmitEditing={() => { if (draft !== stored) void save(draft); }}
              placeholder={spec.kind === "date" ? "YYYY-MM-DD" : undefined}
              keyboardType={spec.kind === "number" ? "decimal-pad" : "numbers-and-punctuation"}
              autoCapitalize="none"
              className="w-32 py-1 text-right"
            />
            {spec.kind === "number" ? <Text variant="micro" className="w-8 text-text-muted">{spec.unit}</Text> : null}
          </View>
        )}
      </View>
      <Text variant="micro" className="text-text-muted">{spec.help}</Text>
      {error ? <Text variant="micro" className="!text-danger" testID={`setting-${name}-error`}>{error}</Text> : null}
      {draft !== stored && spec.kind !== "choice" ? (
        <View className="flex-row gap-3 self-end">
          <Pressable onPress={() => { setDraft(stored); setError(null); }} hitSlop={8} className="justify-center"><Text variant="caption" className="text-text-muted">Cancel</Text></Pressable>
          <Button testID={`setting-${name}-save`} label={busy ? "Saving…" : "Save"} variant="primary" size="sm" disabled={busy} onPress={() => void save(draft)} />
        </View>
      ) : null}
    </View>
  );
}
