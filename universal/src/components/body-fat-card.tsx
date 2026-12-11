import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Input, Pill, PillGroup } from "soma-style";
import { addBodyFatMeasurement, getBodyFat, removeBodyFatMeasurement } from "../lib/api";
import {
  METHODS, METHOD_NAME, NAVY_NOTE, emptyForm, measurementBody, measurementText, nowText, sourceText, waterLines,
  type BodyFatAnswer, type BodyFatMethod, type MeasurementForm,
} from "../lib/body-fat";
import { dayMonthYear } from "../lib/card-words";
import { CardError } from "./card-row";

function Field({
  label, value, onChange, placeholder, numeric = true, testID,
}: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string; numeric?: boolean; testID: string;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text variant="caption" className="flex-1 text-text-secondary">{label}</Text>
      <Input
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        keyboardType={numeric ? "decimal-pad" : "default"}
        autoCapitalize="none"
        className="w-36 py-1 text-right"
        testID={testID}
      />
    </View>
  );
}

/**
 * Body fat and water (#1344), the app's side of the web card (#1291): where the day's body fat comes
 * from (a measurement moved to the day's weight by Forbes's rule, or the profile's estimate), the
 * water in the weight from creatine and carbohydrate, the last measurements, and a form to add one
 * from a tape measure, a DEXA scan, calipers or a clinic's scan. Reads and writes
 * /api/nutrition/body-fat. A scale's own body-fat readings are never used.
 */
export function BodyFatCard({ today }: { today: string }) {
  const [data, setData] = useState<BodyFatAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [method, setMethod] = useState<BodyFatMethod>("navy");
  const [form, setForm] = useState<MeasurementForm>(() => emptyForm(today));
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await getBodyFat();
    if (r.ok) setData(r.data); else setError(r.error);
  }, []);

  useEffect(() => {
    let alive = true;
    void getBodyFat().then((r) => {
      if (!alive) return;
      if (r.ok) setData(r.data); else setError(r.error);
    });
    return () => { alive = false; };
  }, []);

  const save = async () => {
    setBusy(true);
    const r = await addBodyFatMeasurement(measurementBody(method, form));
    if (r.ok) {
      setError(null);
      setAdding(false);
      setForm(emptyForm(today));
      await load();
    } else setError(r.error);
    setBusy(false);
  };

  const remove = async (id: number) => {
    setBusy(true);
    const r = await removeBodyFatMeasurement(id);
    if (r.ok) await load(); else setError(r.error);
    setBusy(false);
  };

  const c = data?.composition ?? null;
  if (!c && !error) return null;
  const set = (key: keyof MeasurementForm) => (v: string) => { setForm((f) => ({ ...f, [key]: v })); setError(null); };
  const now = nowText(c);
  const water = c && data?.water ? waterLines(data.water, c.weightKg) : [];
  const list = data?.measurements ?? [];

  return (
    <Card className="gap-2" testID="body-fat-card">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="eyebrow">Body fat and water</Text>
        {now ? <Text variant="caption" className="tabular-nums text-text" testID="body-fat-now">{now}</Text> : null}
      </View>
      <CardError text={error} />
      {c ? <Text variant="micro" testID="body-fat-source">{sourceText(c)}</Text> : null}
      {water.length ? (
        <View className="gap-1 border-t border-border pt-2" testID="body-fat-water">
          {water.map((l) => <Text key={l} variant="micro">{l}</Text>)}
        </View>
      ) : null}
      {list.length > 0 ? (
        <View className="gap-1" testID="body-fat-list">
          {list.map((m) => (
            <View key={m.id} className="flex-row items-baseline justify-between gap-3">
              <Text variant="caption" className="flex-1 text-text">
                <Text variant="caption" className="tabular-nums text-text-muted">{`${dayMonthYear(m.measuredOn)} `}</Text>
                {measurementText(m)}
              </Text>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void remove(m.id)} hitSlop={8} testID={`body-fat-remove-${m.id}`}>
                <Text variant="micro">Remove</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {adding ? (
        <View className="gap-2 border-t border-border pt-2" testID="body-fat-form">
          <Text variant="caption" className="text-text-secondary">How</Text>
          <PillGroup className="gap-1.5">
            {METHODS.map((m) => (
              <Pill key={m} label={METHOD_NAME[m]} active={method === m} onPress={() => { setMethod(m); setError(null); }} testID={`body-fat-method-${m}`} />
            ))}
          </PillGroup>
          <Field label="When (YYYY-MM-DD)" value={form.measured_on} onChange={set("measured_on")} placeholder={today} numeric={false} testID="body-fat-measured_on" />
          {method === "navy" ? (
            <>
              <Field label="Neck, cm" value={form.neck_cm} onChange={set("neck_cm")} placeholder="38" testID="body-fat-neck_cm" />
              <Field label="Waist at the navel, cm" value={form.waist_cm} onChange={set("waist_cm")} placeholder="86" testID="body-fat-waist_cm" />
              <Field label="Hips, cm (women only)" value={form.hip_cm} onChange={set("hip_cm")} placeholder="" testID="body-fat-hip_cm" />
              <Text variant="micro">{NAVY_NOTE}</Text>
            </>
          ) : (
            <Field label="Body fat, %" value={form.body_fat_pct} onChange={set("body_fat_pct")} placeholder="21.5" testID="body-fat-body_fat_pct" />
          )}
          <Field label="Weight, kg (optional)" value={form.weight_kg} onChange={set("weight_kg")} placeholder="the weigh-in that day" testID="body-fat-weight_kg" />
          <Field label="Note" value={form.notes} onChange={set("notes")} placeholder="" numeric={false} testID="body-fat-notes" />
          <View className="flex-row flex-wrap gap-1.5">
            <Button label="Save the measurement" variant="secondary" size="sm" disabled={busy} onPress={() => void save()} testID="body-fat-save" />
            <Button label="Cancel" variant="ghost" size="sm" onPress={() => { setAdding(false); setError(null); }} testID="body-fat-cancel" />
          </View>
        </View>
      ) : (
        <Button label="Add a measurement" variant="secondary" size="sm" className="self-start" onPress={() => setAdding(true)} testID="body-fat-add" />
      )}
    </Card>
  );
}
