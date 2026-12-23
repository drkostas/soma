import { useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { Text, Card, Button, Input, Pill } from "soma-style";
import { parseClock, type Reminder } from "macro-engine-core";
import { getReminders, saveReminder } from "../lib/api";
import { allowReminders, canRemind, remindersAllowed, syncReminders } from "../lib/reminders";

/** When to be reminded to weigh in, log a meal or close the day (#1376). This phone sends them itself (lib/reminders). */
export function ReminderSettings() {
  const [list, setList] = useState<Reminder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allowed, setAllowed] = useState(true);

  useEffect(() => {
    let alive = true;
    void getReminders().then((r) => {
      if (!alive) return;
      if (r.ok) setList(r.data.reminders);
      else setError(r.error);
    });
    // Read again on the way back from the phone's own settings.
    const check = () => { if (canRemind) void remindersAllowed().then((ok) => { if (alive) setAllowed(ok); }); };
    check();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") check(); });
    return () => { alive = false; sub.remove(); };
  }, []);

  const change = async (id: string, to: { time?: string; enabled?: boolean }): Promise<boolean> => {
    setError(null);
    if (to.enabled && canRemind) setAllowed(await allowReminders());
    const r = await saveReminder(id, to);
    if (!r.ok) { setError(r.error); return false; }
    setList(r.data.reminders);
    void syncReminders();
    return true;
  };

  const anyOn = list?.some((r) => r.enabled) ?? false;
  return (
    <Card className="gap-3" testID="reminder-settings">
      <Text variant="eyebrow">Reminders</Text>
      <Text variant="micro" className="text-text-muted">
        {canRemind ? "Notifications from this phone. A meal that is already logged or skipped is not asked about." : "The phone app sends these as notifications. A meal that is already logged or skipped is not asked about."}
      </Text>
      {error ? <Text variant="micro" className="!text-danger">{error}</Text> : null}
      {anyOn && !allowed ? (
        <View className="flex-row items-center justify-between gap-3">
          <Text variant="caption" className="flex-1 !text-danger">Notifications are off for soma on this phone.</Text>
          <Button label="Open settings" variant="secondary" size="sm" onPress={() => void Linking.openSettings()} />
        </View>
      ) : null}
      {list?.map((r) => <Row key={`${r.id}-${r.time}`} r={r} onChange={(to) => change(r.id, to)} />)}
    </Card>
  );
}

function Row({ r, onChange }: { r: Reminder; onChange: (to: { time?: string; enabled?: boolean }) => Promise<boolean> }) {
  const [draft, setDraft] = useState(r.time);
  const saveTime = async () => {
    if (draft === r.time) return;
    if (!parseClock(draft) || !(await onChange({ time: draft }))) setDraft(r.time);
  };
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text variant="body" className="flex-1 text-text">{r.label}</Text>
      <Input
        testID={`reminder-${r.id}-time`}
        accessibilityLabel={`${r.label} time`}
        value={draft}
        onChangeText={setDraft}
        onBlur={() => void saveTime()}
        placeholder="HH:MM"
        keyboardType="numbers-and-punctuation"
        className="w-20 py-1 text-center"
      />
      <Pill testID={`reminder-${r.id}`} label={r.enabled ? "On" : "Off"} active={r.enabled} onPress={() => void onChange({ enabled: !r.enabled })} />
    </View>
  );
}
