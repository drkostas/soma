import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Stepper } from "soma-style";
import { changeDietMode, getDietMode } from "../lib/api";
import { bodyText, durationText, numberStep, numberText, railLines, type ModeOption, type ModeResponse } from "../lib/diet-mode";

const TONE_COLOR = { ok: "#6ad4a0", warn: "#e0a458", muted: "#8a97a3" } as const;

/** One mode's row: its name, why it cannot be chosen (or its tagline), its number, and its details. */
function ModeRow({
  o, open, busy, onToggle, onChoose, onSaveNumber,
}: {
  o: ModeOption; open: boolean; busy: boolean;
  onToggle: () => void; onChoose: () => void; onSaveNumber: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? o.calories?.value ?? 0;
  return (
    <View
      testID={`diet-mode-${o.mode}`}
      className={`rounded-md border px-3 py-2 ${o.current ? "border-teal bg-surface-elevated" : "border-border"}`}
    >
      <View className="flex-row items-center gap-2">
        <Pressable className="flex-1" onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}>
          <Text variant="body" className={o.allowed ? "text-text" : "text-text-muted"}>{o.label}</Text>
          <Text variant="micro" style={o.reasonText ? { color: TONE_COLOR.warn } : undefined}>{o.reasonText ?? o.tagline}</Text>
          {o.calories ? (
            <Text variant="micro" className="tabular-nums" testID={`diet-mode-number-${o.mode}`}>
              {o.calories.label}: {numberText(o.calories)}
            </Text>
          ) : null}
        </Pressable>
        {o.current ? (
          <Text variant="micro" className="text-teal uppercase">current</Text>
        ) : (
          <Button label="Choose" variant="secondary" size="sm" disabled={!o.allowed || busy} onPress={onChoose} testID={`diet-mode-choose-${o.mode}`} />
        )}
      </View>
      {open ? (
        <View className="mt-2 gap-1">
          <Text variant="micro">{o.description}</Text>
          {o.rules.map((rule) => <Text key={rule} variant="micro">{`• ${rule}`}</Text>)}
          {o.maxDurationDays ? <Text variant="micro">At most {o.maxDurationDays} days at a time.</Text> : null}
          {o.calories ? (
            <View className="mt-1 gap-1">
              <View className="flex-row items-center justify-between">
                <Text variant="caption" className="text-text-secondary">{o.calories.label}</Text>
                <Stepper
                  value={value}
                  step={numberStep(o.calories)}
                  min={o.calories.min}
                  max={o.calories.max}
                  onChange={(v) => setDraft(Math.round(v * 10) / 10)}
                />
              </View>
              <View className="flex-row items-center justify-between">
                <Text variant="micro">{`${numberText({ ...o.calories, value })}, from ${o.calories.min} to ${o.calories.max}`}</Text>
                <Button
                  label={busy ? "Saving" : "Save"}
                  variant="secondary"
                  size="sm"
                  disabled={busy || draft === null || draft === o.calories.value}
                  onPress={() => { onSaveNumber(value); setDraft(null); }}
                  testID={`diet-mode-save-${o.mode}`}
                />
              </View>
              <Text variant="micro">{o.calories.explanation}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The diet mode (#1334), the app's side of the web card: which mode is in force and for how long,
 * every mode with the reason when it cannot be chosen now and its own number, and the safety rails
 * in words. The modes, their rules and numbers come from macro-engine-core on the server.
 */
export function DietModeCard({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<ModeResponse | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    void getDietMode().then((d) => { if (alive) setData(d); });
    return () => { alive = false; };
  }, []);

  const change = useCallback(async (body: { mode: string } | { mode: string; value: number }, done: string) => {
    setBusy(true);
    setMessage(null);
    const r = await changeDietMode(body);
    setBusy(false);
    if (!r.ok) { setMessage({ ok: false, text: r.error }); return; }
    setData(r.data);
    setMessage({ ok: true, text: done });
    onChanged?.();
  }, [onChanged]);

  if (!data) return null;
  const current = data.options?.find((o) => o.current);
  const duration = durationText(data.state);
  const body = bodyText(data.body, data.tier);

  return (
    <Card className="gap-2" testID="diet-mode-card">
      <View className="gap-0.5">
        <Text variant="eyebrow">Diet mode</Text>
        <Text variant="title">{current?.label ?? data.state.current}</Text>
        {duration ? <Text variant="micro" style={data.state.overLimitDays ? { color: TONE_COLOR.warn } : undefined}>{duration}</Text> : null}
        {body ? <Text variant="micro">{body}</Text> : null}
      </View>

      {data.options === null ? (
        <Text variant="micro">Which modes are open depends on the body-fat estimate in the nutrition profile, and none is set.</Text>
      ) : (
        <View className="gap-1.5">
          {data.options.map((o) => (
            <ModeRow
              key={o.mode}
              o={o}
              open={open === o.mode}
              busy={busy}
              onToggle={() => setOpen(open === o.mode ? null : o.mode)}
              onChoose={() => void change({ mode: o.mode }, `Switched to ${o.label}`)}
              onSaveNumber={(value) => void change({ mode: o.mode, value }, `Saved the ${o.label.toLowerCase()} number`)}
            />
          ))}
        </View>
      )}

      {data.rails ? (
        <View className="gap-0.5 border-t border-border pt-2" testID="safety-rails">
          <Text variant="eyebrow">Safety rails</Text>
          {railLines(data.rails).map((l) => (
            <View key={l.label} className="flex-row gap-2">
              <Text variant="micro" className="w-24">{l.label}</Text>
              <Text variant="micro" className="flex-1" style={{ color: TONE_COLOR[l.tone] }}>{l.text}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {message ? (
        <Text variant="micro" accessibilityRole="alert" style={{ color: message.ok ? TONE_COLOR.ok : TONE_COLOR.warn }}>{message.text}</Text>
      ) : null}
    </Card>
  );
}
