import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Modal, Pill, PillGroup, Input } from "soma-style";
import { timeStr } from "banister";
import { useRaceResults, addRaceResult, removeRaceResult, type RaceResult } from "../lib/api";
import { DISTANCE_CHOICES, OTHER, distanceFields, fmtRaceDay, localToday, previewLine } from "../lib/race-form";

/**
 * Race results entered by hand, on the Training tab (#1323), as on the web training page (#1285).
 *
 * Each race counts as an all-out effort in the Banister fit, beside the hard runs found in the
 * Garmin activities. The VDOT a race implies shows at once, and the current VDOT moves after the
 * next hourly sync, which refits the model.
 */
function RaceRow({ r, confirming, busy, onAsk, onRemove, onKeep }: {
  r: RaceResult; confirming: boolean; busy: boolean; onAsk: () => void; onRemove: () => void; onKeep: () => void;
}) {
  return (
    <View className="gap-0.5 border-t border-border-subtle pt-2" testID={`race-result-${r.id}`}>
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="body" className="flex-1 text-text" numberOfLines={1}>
          {r.name ?? r.distanceLabel}
          {r.name ? <Text variant="micro" className="text-text-muted">{`  ${r.distanceLabel}`}</Text> : null}
        </Text>
        <Text variant="body" className="tabular-nums text-text">{timeStr(r.timeSeconds)}</Text>
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="micro" className="tabular-nums text-text-muted">{fmtRaceDay(r.date)}</Text>
        <View className="flex-row items-center gap-2">
          <Text variant="micro" className="tabular-nums text-text-secondary">VDOT {r.vdot.toFixed(1)}</Text>
          {confirming ? null : (
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove the race of ${fmtRaceDay(r.date)}`} onPress={onAsk} hitSlop={10} className="px-1" testID={`race-remove-${r.id}`}>
              <Text variant="caption" className="text-text-muted">×</Text>
            </Pressable>
          )}
        </View>
      </View>
      {confirming ? (
        <View className="flex-row flex-wrap items-center justify-end gap-2 pt-1">
          <Text variant="micro" className="text-text-muted" style={{ flexShrink: 1 }}>Remove this race? The model stops using it at the next sync.</Text>
          <Button label={busy ? "Removing…" : "Remove"} variant="warm" size="sm" disabled={busy} onPress={onRemove} testID={`race-remove-confirm-${r.id}`} />
          <Button label="Keep" variant="ghost" size="sm" onPress={onKeep} />
        </View>
      ) : null}
    </View>
  );
}

export function RaceResultsCard({ currentVdot }: { currentVdot: number | null | undefined }) {
  const { data, refetch } = useRaceResults();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(localToday);
  const [choice, setChoice] = useState("half");
  const [km, setKm] = useState("");
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const preview = useMemo(() => previewLine(choice, km, time, currentVdot), [choice, km, time, currentVdot]);

  function openForm() {
    setDate(localToday());
    setError(null);
    setMsg(null);
    setOpen(true);
  }
  // Any change to the form clears the server's refusal, so the preview takes its place again.
  function edit<T>(set: (v: T) => void) {
    return (v: T) => { set(v); setError(null); };
  }

  async function onAdd() {
    setBusy(true);
    setError(null);
    const r = await addRaceResult({ date: date.trim(), ...distanceFields(choice, km), time: time.trim(), name: name.trim() || undefined });
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "The race was not saved.");
      return;
    }
    setOpen(false);
    setTime("");
    setName("");
    setMsg("Saved. Your current VDOT changes after the next hourly sync.");
    refetch();
  }

  async function onRemove(id: number) {
    setBusy(true);
    const r = await removeRaceResult(id);
    setBusy(false);
    setConfirmId(null);
    setMsg(r.ok ? "Removed. The model stops using it at the next sync." : (r.error ?? "The race was not removed."));
    refetch();
  }

  return (
    <Card className="gap-2" testID="race-results-card">
      <View className="flex-row items-center justify-between">
        <Text variant="eyebrow">Race results</Text>
        <Button label="Add race" variant="secondary" size="sm" onPress={openForm} testID="race-add" />
      </View>

      {data === null ? (
        <Text variant="micro" className="text-text-muted">Loading…</Text>
      ) : data.length === 0 ? (
        <Text variant="caption" className="text-text-secondary" testID="race-results-empty">
          No race results yet. A race you enter counts as an all-out effort when the model sets your VDOT.
        </Text>
      ) : (
        <View testID="race-results-list">
          {data.map((r) => (
            <RaceRow
              key={r.id}
              r={r}
              confirming={confirmId === r.id}
              busy={busy}
              onAsk={() => setConfirmId(r.id)}
              onRemove={() => onRemove(r.id)}
              onKeep={() => setConfirmId(null)}
            />
          ))}
        </View>
      )}

      {msg ? <Text variant="caption" className="text-text" testID="race-results-msg">{msg}</Text> : null}
      <Text variant="micro" className="text-text-muted">
        On a race day the race replaces the run your watch recorded, because the course distance is more exact than GPS.
      </Text>

      <Modal visible={open} onClose={() => setOpen(false)} title="Add a race">
        <View className="gap-3" testID="race-form">
          <Text variant="caption" className="text-text-secondary">Race day (YYYY-MM-DD)</Text>
          <Input value={date} onChangeText={edit(setDate)} autoCapitalize="none" keyboardType="numbers-and-punctuation" testID="race-form-date" />
          <Text variant="caption" className="text-text-secondary">Distance</Text>
          <PillGroup className="gap-2">
            {DISTANCE_CHOICES.map((c) => (
              <Pill
                key={c.key}
                label={c.label}
                active={choice === c.key}
                onPress={() => { setChoice(c.key); setError(null); }}
                testID={`race-form-distance-${c.key}`}
              />
            ))}
          </PillGroup>
          {choice === OTHER ? (
            <Input value={km} onChangeText={edit(setKm)} keyboardType="decimal-pad" placeholder="Kilometres, such as 15" testID="race-form-km" />
          ) : null}
          <Text variant="caption" className="text-text-secondary">Time</Text>
          <Input value={time} onChangeText={edit(setTime)} keyboardType="numbers-and-punctuation" autoCapitalize="none" placeholder="1:43:27" className="tabular-nums" testID="race-form-time" />
          <Text variant="caption" className="text-text-secondary">Name (optional)</Text>
          <Input value={name} onChangeText={setName} maxLength={80} placeholder="City half marathon" testID="race-form-name" />
          {/* The server's refusal takes the preview's place until the form changes, so the reason shows once. */}
          {error ? (
            <Text variant="caption" className="text-danger" testID="race-form-error">{error}</Text>
          ) : (
            <Text variant="caption" className="tabular-nums text-text-secondary" testID="race-form-preview">{preview}</Text>
          )}
          <View className="flex-row justify-end gap-2 pt-1">
            <Button label="Cancel" variant="ghost" size="sm" onPress={() => setOpen(false)} />
            <Button label={busy ? "Saving…" : "Add race"} variant="primary" size="sm" disabled={busy} onPress={onAdd} testID="race-form-submit" />
          </View>
        </View>
      </Modal>
    </Card>
  );
}
