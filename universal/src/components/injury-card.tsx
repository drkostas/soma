import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Text, Card, Button, Input, Pill, PillGroup } from "soma-style";
import { getInjury, markInjuryRecovered, reportInjury } from "../lib/api";
import {
  INJURY_PROMPT, INJURY_TYPES, TYPE_NAME, floorNote, moduleParts, phaseText, proteinText, showInjuryCard, sinceText,
  type InjuryState, type InjuryType,
} from "../lib/injury";
import { CardError, CardRow } from "./card-row";

/**
 * Injury nutrition (#1344), the app's side of the web card (#1290). Shown in the injured diet mode,
 * or while an injury is logged and not marked recovered. It gives the protein per kg for the
 * injury's type and the supplements its module names, as guidance, and leaves the day's targets as
 * they are. In the injured mode with no injury open, it asks what the injury is.
 */
export function InjuryCard({ today }: { today: string }) {
  const [state, setState] = useState<InjuryState | null>(null);
  const [type, setType] = useState<InjuryType>("strain");
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await getInjury();
    if (r.ok) setState(r.data);
  }, []);

  useEffect(() => {
    let alive = true;
    void getInjury().then((r) => { if (alive && r.ok) setState(r.data); });
    return () => { alive = false; };
  }, []);

  const send = useCallback(async (act: () => ReturnType<typeof markInjuryRecovered>) => {
    setBusy(true);
    setError(null);
    const r = await act();
    if (r.ok) { setNotes(""); await refresh(); } else setError(r.error);
    setBusy(false);
  }, [refresh]);

  if (!showInjuryCard(state)) return null;
  const a = state.active;
  const m = a ? moduleParts(a) : null;

  return (
    <Card className="gap-2" testID="injury-card">
      <Text variant="eyebrow">Injury</Text>
      <CardError text={error} />
      {a && m ? (
        <>
          <View className="flex-row items-baseline justify-between gap-3">
            <Text variant="caption" className="flex-1 text-text">
              {TYPE_NAME[a.injury.type]}
              {a.injury.notes ? <Text variant="caption" className="text-text-muted">{`, ${a.injury.notes}`}</Text> : null}
            </Text>
            <Text variant="micro" className="tabular-nums">{sinceText(a)}</Text>
          </View>
          <Text variant="micro" testID="injury-phase">{phaseText(a)}</Text>
          <CardRow label="Protein, at least" value={proteinText(a)} testID="injury-protein" />
          <Text variant="caption" className="text-text">
            <Text variant="caption" className="text-text-muted">{m.label}</Text>
            {m.supplements}
            <Text variant="caption" className="text-text-muted">{m.rationale}</Text>
          </Text>
          <Text variant="micro" testID="injury-floor-note">{floorNote(state.mode)}</Text>
          <Button
            label="Mark recovered"
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={busy}
            onPress={() => void send(markInjuryRecovered)}
            testID="injury-recovered"
          />
        </>
      ) : (
        <View className="gap-2" testID="injury-form">
          <Text variant="micro">{INJURY_PROMPT}</Text>
          <Text variant="caption" className="text-text-secondary">What</Text>
          <PillGroup className="gap-1.5">
            {INJURY_TYPES.map((t) => (
              <Pill key={t} label={TYPE_NAME[t]} active={type === t} onPress={() => setType(t)} testID={`injury-type-${t}`} />
            ))}
          </PillGroup>
          <Text variant="caption" className="text-text-secondary">When (YYYY-MM-DD)</Text>
          <Input value={date} onChangeText={setDate} autoCapitalize="none" keyboardType="numbers-and-punctuation" testID="injury-date" />
          <Text variant="caption" className="text-text-secondary">Note</Text>
          <Input value={notes} onChangeText={setNotes} maxLength={500} placeholder="left calf" testID="injury-notes" />
          <Button
            label="Save the injury"
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={busy}
            onPress={() => void send(() => reportInjury({ type, injury_date: date.trim(), notes }))}
            testID="injury-save"
          />
        </View>
      )}
    </Card>
  );
}
