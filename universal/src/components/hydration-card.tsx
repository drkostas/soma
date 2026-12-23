import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Input, ProgressBar } from "soma-style";
import { getWaterDay, logWater, removeWater } from "../lib/api";
import {
  KIND_NAME, NO_TARGET_TEXT, QUICK_DRINKS, alcoholText, entryText, entryTime, lessText, ml, parseSodium,
  lowSodiumText, sodiumNote, sodiumTargetText, targetWhyText, waterPct, type DrinkKind, type HydrationDay,
} from "../lib/hydration";
import { CardError, CardRow } from "./card-row";

/**
 * A day's water and sodium (#1344), the app's side of the web card (#1290): the day's effective
 * water against the target, one-press drinks with any sodium added to them, the day's drinks, and
 * the sodium target from the sweat Garmin estimated. Reads and writes /api/nutrition/hydration.
 */
export function HydrationCard({ date }: { date: string }) {
  const [day, setDay] = useState<HydrationDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sodium, setSodium] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await getWaterDay(date);
    if (r.ok) { setDay(r.data); setError(null); } else setError(r.error);
  }, [date]);

  useEffect(() => {
    let alive = true;
    void getWaterDay(date).then((r) => {
      if (!alive) return;
      if (r.ok) { setDay(r.data); setError(null); } else setError(r.error);
    });
    return () => { alive = false; };
  }, [date]);

  const log = useCallback(async (kind: DrinkKind, volumeMl: number) => {
    const s = parseSodium(sodium);
    if (!s.ok) { setError(s.error); return; }
    setBusy(true);
    const r = await logWater({ kind, volume_ml: volumeMl, sodium_mg: s.mg, date });
    if (r.ok) { setSodium(""); await refresh(); } else setError(r.error);
    setBusy(false);
  }, [date, sodium, refresh]);

  const remove = useCallback(async (id: number) => {
    setBusy(true);
    await removeWater(id);
    await refresh();
    setBusy(false);
  }, [refresh]);

  if (!day && !error) return null;
  const target = day?.water?.beverageMl ?? null;
  const why = day ? targetWhyText(day) : null;
  const less = day ? lessText(day) : null;

  return (
    <Card className="gap-2" testID="hydration-card">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="eyebrow">Water</Text>
        {day ? (
          <Text variant="caption" className="tabular-nums text-text" testID="hydration-total">
            {ml(day.totals.effectiveMl)}
            {target !== null ? <Text variant="caption" className="text-text-muted">{` of ${ml(target)}`}</Text> : null}
          </Text>
        ) : null}
      </View>
      <CardError text={error} />
      {day ? (
        <>
          {target !== null ? (
            <View accessibilityRole="progressbar" accessibilityLabel="Water drunk against the day's target" accessibilityValue={{ min: 0, max: 100, now: waterPct(day) }}>
              <ProgressBar pct={waterPct(day) / 100} color="#0ea5e9" className="h-2" />
            </View>
          ) : (
            <Text variant="micro">{NO_TARGET_TEXT}</Text>
          )}
          {why ? <Text variant="micro" testID="hydration-target-why">{why}</Text> : null}
          {less ? <Text variant="micro">{less}</Text> : null}

          <View className="flex-row flex-wrap gap-1.5" accessibilityLabel="Log a drink">
            {QUICK_DRINKS.map((q) => (
              <Button
                key={`${q.kind}-${q.ml}`}
                label={`+ ${q.label} ${q.ml} mL`}
                variant="secondary"
                size="sm"
                disabled={busy}
                onPress={() => void log(q.kind, q.ml)}
                testID={`hydration-add-${q.kind}-${q.ml}`}
              />
            ))}
          </View>
          <View className="flex-row items-center gap-2">
            <Text variant="micro" className="flex-1">Sodium added to the next drink, mg</Text>
            <Input
              value={sodium}
              onChangeText={(v) => { setSodium(v); setError(null); }}
              keyboardType="number-pad"
              placeholder="0"
              className="w-20 py-1 text-right tabular-nums"
              testID="hydration-sodium"
            />
          </View>

          {day.entries.length > 0 || day.alcohol.length > 0 ? (
            <View className="gap-1" testID="hydration-entries">
              {day.entries.map((e) => (
                <View key={e.id} className="flex-row items-center justify-between gap-3">
                  <Text variant="caption" className="flex-1 text-text">
                    <Text variant="caption" className="tabular-nums text-text-muted">{`${entryTime(e.loggedAt)} `}</Text>
                    {entryText(e)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${KIND_NAME[e.kind]} ${ml(e.volumeMl)}`}
                    disabled={busy}
                    onPress={() => void remove(e.id)}
                    hitSlop={8}
                    testID={`hydration-remove-${e.id}`}
                  >
                    <Text variant="micro">Remove</Text>
                  </Pressable>
                </View>
              ))}
              {day.alcohol.map((a, i) => (
                <Text key={`alcohol-${i}`} variant="caption" className="text-text">{alcoholText(a)}</Text>
              ))}
            </View>
          ) : null}

          {lowSodiumText(day) ? (
            <Text variant="caption" className="text-warm" testID="hydration-low-sodium">{lowSodiumText(day)}</Text>
          ) : null}

          <View className="gap-0.5 border-t border-border pt-2" testID="hydration-sodium-target">
            <CardRow label="Sodium target" value={sodiumTargetText(day)} />
            <Text variant="micro">{sodiumNote(day)}</Text>
          </View>
        </>
      ) : null}
    </Card>
  );
}
