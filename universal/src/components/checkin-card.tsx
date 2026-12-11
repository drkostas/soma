import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text, Card, Button, Pill, PillGroup } from "soma-style";
import { getCheckin, saveCheckin, saveScreening } from "../lib/api";
import {
  CHECKIN_ITEMS, EMPTY_SCOFF, NEUTRAL_ANSWERS, PHQ_CHOICES, PHQ_LEAD, PHQ_QUESTIONS, SCOFF_QUESTIONS, SCREENING_DUE_TEXT,
  alertText, effortQuestion, effortValueText, scoreText, screeningBody, screeningOutcomeText, strainText,
  type CheckinAnswers, type CheckinDay, type PhqDraft, type ScoffDraft, type ScreeningResult,
} from "../lib/checkin";
import { CardError, CardRow } from "./card-row";

/**
 * One answer on a scale: a row of numbered cells to tap, with what the two ends mean under it. The
 * web card uses a range slider; a row of cells is the same scale and easier to hit with a thumb.
 */
function Scale({
  name, value, valueText, from, to, best, worst, onChange, testID,
}: {
  name: string; value: number | null; valueText: string; from: number; to: number; best: string; worst: string;
  onChange: (v: number) => void; testID: string;
}) {
  const cells = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <View className="gap-1" testID={testID}>
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="caption" className="flex-1 text-text">{name}</Text>
        <Text variant="micro" className="tabular-nums" testID={`${testID}-value`}>{valueText}</Text>
      </View>
      <View className="flex-row gap-1">
        {cells.map((n) => {
          const on = n === value;
          return (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={`${name} ${n}`}
              accessibilityState={{ selected: on }}
              onPress={() => onChange(n)}
              className={`h-8 flex-1 items-center justify-center rounded-md border ${on ? "border-teal bg-teal-bg" : "border-border"}`}
              testID={`${testID}-${n}`}
            >
              <Text variant="micro" className={on ? "text-teal" : "text-text-muted"}>{n}</Text>
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row justify-between">
        <Text variant="micro">{`${from} ${best}`}</Text>
        <Text variant="micro">{`${to} ${worst}`}</Text>
      </View>
    </View>
  );
}

/** The monthly PHQ-2 and SCOFF questions, offered once a month and skippable. */
function Screening({ onDone }: { onDone: (r: ScreeningResult) => void }) {
  const [open, setOpen] = useState(false);
  const [phq, setPhq] = useState<PhqDraft>([null, null]);
  const [scoff, setScoff] = useState<ScoffDraft>(EMPTY_SCOFF);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = screeningBody(phq, scoff);

  const submit = async (b: Parameters<typeof saveScreening>[0]) => {
    setBusy(true);
    const r = await saveScreening(b);
    setBusy(false);
    if (r.ok) onDone(r.data);
    else setError(r.error);
  };

  if (!open) {
    return (
      <View className="gap-2 border-t border-border pt-2" testID="screening-due">
        <Text variant="micro">{SCREENING_DUE_TEXT}</Text>
        <View className="flex-row gap-1.5">
          <Button label="Answer" variant="secondary" size="sm" onPress={() => setOpen(true)} testID="screening-open" />
          <Button label="Skip" variant="ghost" size="sm" disabled={busy} onPress={() => void submit({ skipped: true })} testID="screening-skip" />
        </View>
        <CardError text={error} />
      </View>
    );
  }
  return (
    <View className="gap-2 border-t border-border pt-2" testID="screening-form">
      <Text variant="micro">{PHQ_LEAD}</Text>
      {PHQ_QUESTIONS.map((q, i) => (
        <View key={q} className="gap-1">
          <Text variant="caption" className="text-text">{q}</Text>
          <PillGroup className="gap-1">
            {PHQ_CHOICES.map((t, v) => (
              <Pill
                key={t}
                label={t}
                active={phq[i] === v}
                onPress={() => setPhq((p) => (i === 0 ? [v, p[1]] : [p[0], v]))}
                testID={`screening-phq-${i}-${v}`}
              />
            ))}
          </PillGroup>
        </View>
      ))}
      {SCOFF_QUESTIONS.map((s) => (
        <View key={s.key} className="flex-row items-center justify-between gap-3">
          <Text variant="caption" className="flex-1 text-text">{s.q}</Text>
          <View className="flex-row gap-1">
            {[true, false].map((v) => (
              <Pill
                key={String(v)}
                label={v ? "Yes" : "No"}
                active={scoff[s.key] === v}
                onPress={() => setScoff((x) => ({ ...x, [s.key]: v }))}
                testID={`screening-${s.key}-${v ? "yes" : "no"}`}
              />
            ))}
          </View>
        </View>
      ))}
      <CardError text={error} />
      <View className="flex-row flex-wrap gap-1.5">
        <Button
          label="Save the answers"
          variant="secondary"
          size="sm"
          disabled={!body || busy}
          onPress={() => { if (body) void submit(body); }}
          testID="screening-submit"
        />
        <Button label="Skip this month" variant="ghost" size="sm" disabled={busy} onPress={() => void submit({ skipped: true })} />
      </View>
    </View>
  );
}

/**
 * The morning check-in (#1344), the app's side of the web card (#1291). Four answers from 1 (best)
 * to 7 (worst), how hard the day before's training felt when there was any, and the readiness score
 * against the person's own last 28 check-ins. The week's training strain and the night's sleep
 * score are shown with it, and once a month the screening is offered. Nothing here changes a target.
 */
export function CheckinCard({ date }: { date: string }) {
  const [day, setDay] = useState<CheckinDay | null>(null);
  const [draft, setDraft] = useState<CheckinAnswers>(NEUTRAL_ANSWERS);
  const [rpe, setRpe] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [screened, setScreened] = useState<ScreeningResult | null>(null);

  useEffect(() => {
    let alive = true;
    void getCheckin(date).then((r) => {
      if (!alive) return;
      if (r.ok) { setDay(r.data); setError(null); } else { setDay(null); setError(r.error); }
      setEditing(false);
      setRpe(null);
    });
    return () => { alive = false; };
  }, [date]);

  const save = useCallback(async () => {
    setBusy(true);
    const r = await saveCheckin({ ...draft, rpe, date });
    setBusy(false);
    if (r.ok) { setDay(r.data); setEditing(false); setError(null); } else setError(r.error);
  }, [draft, rpe, date]);

  if (!day) return error ? <CardError text={error} /> : null;
  const asking = !day.answers || editing;
  const y = day.yesterday;
  const score = scoreText(day);

  return (
    <Card className="gap-2" testID="checkin-card">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="eyebrow">Morning check-in</Text>
        {day.sleepScore !== null ? (
          <Text variant="micro" testID="checkin-sleep-score">{`Sleep score ${day.sleepScore} of 100`}</Text>
        ) : null}
      </View>
      <CardError text={error} />
      {asking ? (
        <View className="gap-3">
          {CHECKIN_ITEMS.map((it) => (
            <Scale
              key={it.key}
              name={it.name}
              value={draft[it.key]}
              valueText={String(draft[it.key])}
              from={1}
              to={7}
              best={it.best}
              worst={it.worst}
              onChange={(v) => setDraft((d) => ({ ...d, [it.key]: v }))}
              testID={`checkin-${it.key}`}
            />
          ))}
          {y.minutes > 0 ? (
            <Scale
              name={effortQuestion(y.minutes)}
              value={rpe ?? y.rpe}
              valueText={effortValueText(rpe, y.rpe)}
              from={0}
              to={10}
              best="rest"
              worst="the hardest possible"
              onChange={setRpe}
              testID="checkin-rpe"
            />
          ) : null}
          <Button
            label={busy ? "Saving" : "Save the check-in"}
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={busy}
            onPress={() => void save()}
            testID="checkin-save"
          />
        </View>
      ) : score ? (
        <View className="gap-1">
          <CardRow label="Readiness, 4 best to 28 worst" value={score} testID="checkin-score" />
          <Text variant="micro" testID="checkin-alert">{alertText(day)}</Text>
          <Button
            label="Change the answers"
            variant="ghost"
            size="sm"
            className="self-start"
            onPress={() => { if (day.answers) setDraft(day.answers); setEditing(true); }}
            testID="checkin-change"
          />
        </View>
      ) : null}
      <View className="border-t border-border pt-2">
        <CardRow label="Training strain, the 7 days before" value={strainText(day)} testID="checkin-strain" />
      </View>
      {screened ? (
        <Text variant="micro" testID="screening-outcome">{screeningOutcomeText(screened, day.screening.intervalDays)}</Text>
      ) : day.screening.due ? (
        <Screening onDone={setScreened} />
      ) : null}
    </Card>
  );
}
