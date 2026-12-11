"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * The morning check-in (#1291), from /api/nutrition/checkin. Four answers from 1 (best) to 7
 * (worst), how hard the day before's training felt when there was any, and the readiness score
 * against the person's own last 28 check-ins. The week's training strain and the night's sleep
 * score are shown with it. Once a month the PHQ-2 and SCOFF screening is offered, and it can be
 * skipped. Nothing here changes a target.
 */

type Answers = { fatigue: number; sleep: number; stress: number; soreness: number };

interface Day {
  date: string;
  answers: Answers | null;
  score: { total: number; quality: "good" | "moderate" | "poor" } | null;
  alert: { zScore: number; alertLevel: "normal" | "elevated" | "high"; baselineMean: number } | null;
  historyDays: number;
  sleepScore: number | null;
  yesterday: { date: string; minutes: number; rpe: number | null };
  week: { trainingDays: number; rated: number; strain: { total: number; monotony: number; strain: number } | null };
  screening: { due: boolean; lastOfferedOn: string | null; intervalDays: number };
}

interface ScreeningResult {
  skipped: boolean;
  phq2: { score: number; triggersPhq9: boolean } | null;
  scoff: { score: number; flagged: boolean } | null;
}

const ITEMS: { key: keyof Answers; name: string; best: string; worst: string }[] = [
  { key: "fatigue", name: "Tiredness", best: "fresh", worst: "exhausted" },
  { key: "sleep", name: "Last night's sleep", best: "great", worst: "very poor" },
  { key: "stress", name: "Stress", best: "calm", worst: "very stressed" },
  { key: "soreness", name: "Muscle soreness", best: "none", worst: "very sore" },
];

const QUALITY = { good: "Good", moderate: "Moderate", poor: "Poor" } as const;

const PHQ = ["Not at all", "Several days", "More than half the days", "Nearly every day"];

const SCOFF: { key: string; q: string }[] = [
  { key: "sickAfterFull", q: "Do you make yourself sick because you feel uncomfortably full?" },
  { key: "worryControl", q: "Do you worry that you have lost control over how much you eat?" },
  { key: "oneStone3mo", q: "Have you lost more than one stone (6.35 kg) in the last 3 months?" },
  { key: "fatWhenThin", q: "Do you believe you are fat when others say you are too thin?" },
  { key: "foodDominates", q: "Would you say that food dominates your life?" },
];

async function send<T>(path: string, init?: RequestInit): Promise<{ data: T | null; error: string | null }> {
  const r = await fetch(path, { cache: "no-store", ...init });
  if (r.ok) return { data: (await r.json()) as T, error: null };
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  return { data: null, error: j.error ?? `Could not reach the check-in (${r.status})` };
}

function Slider({ item, value, onChange }: { item: (typeof ITEMS)[number]; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block space-y-0.5">
      <div className="flex items-baseline justify-between text-[11px]">
        <span>{item.name}</span>
        <span className="tabular-nums text-muted-foreground">{value}</span>
      </div>
      <input
        type="range"
        min={1}
        max={7}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        data-testid={`checkin-${item.key}`}
        className="w-full accent-sky-500"
      />
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>1 {item.best}</span>
        <span>7 {item.worst}</span>
      </div>
    </label>
  );
}

function Screening({ onDone }: { onDone: (r: ScreeningResult) => void }) {
  const [open, setOpen] = useState(false);
  const [phq, setPhq] = useState<[number | null, number | null]>([null, null]);
  const [scoff, setScoff] = useState<Record<string, boolean | null>>(Object.fromEntries(SCOFF.map((s) => [s.key, null])));
  const [error, setError] = useState<string | null>(null);
  const complete = phq.every((v) => v !== null) && SCOFF.every((s) => scoff[s.key] !== null);

  const submit = async (body: unknown) => {
    const r = await send<ScreeningResult>("/api/nutrition/screening", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (r.data) onDone(r.data);
    else setError(r.error);
  };

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3 border-t border-border pt-2 text-[11px]">
        <span className="text-muted-foreground">The monthly wellbeing questions are due. They take a minute and can be skipped.</span>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={() => setOpen(true)} data-testid="screening-open" className="rounded-md border border-border px-2 py-1 hover:bg-muted">
            Answer
          </button>
          <button type="button" onClick={() => void submit({ skipped: true })} data-testid="screening-skip" className="rounded-md border border-border px-2 py-1 text-muted-foreground hover:bg-muted">
            Skip
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2 border-t border-border pt-2 text-[11px]" data-testid="screening-form">
      <p className="text-muted-foreground">Over the last 2 weeks, how often have you been bothered by these?</p>
      {["Little interest or pleasure in doing things", "Feeling down, depressed or hopeless"].map((q, i) => (
        <label key={q} className="flex items-center justify-between gap-3">
          <span>{q}</span>
          <select
            value={phq[i] ?? ""}
            onChange={(e) => setPhq((p) => (i === 0 ? [Number(e.target.value), p[1]] : [p[0], Number(e.target.value)]))}
            className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
          >
            <option value="" disabled>
              Choose
            </option>
            {PHQ.map((t, v) => (
              <option key={t} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
      ))}
      {SCOFF.map((s) => (
        <div key={s.key} className="flex items-center justify-between gap-3">
          <span>{s.q}</span>
          <div className="flex shrink-0 gap-1">
            {[true, false].map((v) => (
              <button
                key={String(v)}
                type="button"
                onClick={() => setScoff((x) => ({ ...x, [s.key]: v }))}
                className={`rounded-md border px-2 py-0.5 ${scoff[s.key] === v ? "border-sky-500 text-foreground" : "border-border text-muted-foreground"}`}
              >
                {v ? "Yes" : "No"}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error && <p className="text-amber-500">{error}</p>}
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={!complete}
          onClick={() =>
            void submit({ little_interest: phq[0], feeling_down: phq[1], scoff })
          }
          data-testid="screening-submit"
          className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50"
        >
          Save the answers
        </button>
        <button type="button" onClick={() => void submit({ skipped: true })} className="rounded-md border border-border px-2 py-1 text-muted-foreground hover:bg-muted">
          Skip this month
        </button>
      </div>
    </div>
  );
}

function ScreeningOutcome({ r, days }: { r: ScreeningResult; days: number }) {
  if (r.skipped) return <p className="text-[11px] text-muted-foreground">Skipped. The questions come back in {days} days.</p>;
  const notes: string[] = [];
  if (r.phq2?.triggersPhq9) notes.push("Your answers about mood are worth talking over with a doctor.");
  if (r.scoff?.flagged) notes.push("Your answers about eating are worth talking over with a doctor.");
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="screening-outcome">
      {notes.length ? notes.join(" ") : "Saved. Nothing in the answers needs following up."} The questions come back in {days} days.
    </p>
  );
}

export function CheckinCard({ date }: { date: string }) {
  const [day, setDay] = useState<Day | null>(null);
  const [draft, setDraft] = useState<Answers>({ fatigue: 4, sleep: 4, stress: 4, soreness: 4 });
  const [rpe, setRpe] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screened, setScreened] = useState<ScreeningResult | null>(null);

  const load = useCallback(async () => {
    const r = await send<Day>(`/api/nutrition/checkin?date=${date}`);
    setDay(r.data);
    if (r.error) setError(r.error);
  }, [date]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch for the shown day; every setState it causes runs after the response.
    void load();
  }, [load]);

  const save = async () => {
    const r = await send<Day>("/api/nutrition/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft, rpe, date }),
    });
    if (r.data) {
      setDay(r.data);
      setEditing(false);
      setError(null);
    } else setError(r.error);
  };

  if (!day) return error ? <p className="text-[11px] text-amber-500">{error}</p> : null;
  const asking = !day.answers || editing;
  const y = day.yesterday;
  return (
    <Card data-testid="checkin-card">
      <CardContent className="space-y-2 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-xs font-medium text-muted-foreground">Morning check-in</div>
          {day.sleepScore !== null && (
            <div className="text-[11px] text-muted-foreground" data-testid="checkin-sleep-score">
              Sleep score {day.sleepScore} of 100
            </div>
          )}
        </div>
        {error && <p className="text-[11px] text-amber-500">{error}</p>}
        {asking ? (
          <div className="space-y-2">
            {ITEMS.map((it) => (
              <Slider key={it.key} item={it} value={draft[it.key]} onChange={(v) => setDraft((d) => ({ ...d, [it.key]: v }))} />
            ))}
            {y.minutes > 0 && (
              <label className="block space-y-0.5">
                <div className="flex items-baseline justify-between text-[11px]">
                  <span>How hard did the {y.minutes} minutes of training the day before feel?</span>
                  <span className="tabular-nums text-muted-foreground">{rpe ?? y.rpe ?? "not given"}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={rpe ?? y.rpe ?? 5}
                  onChange={(e) => setRpe(Number(e.target.value))}
                  data-testid="checkin-rpe"
                  className="w-full accent-sky-500"
                />
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>0 rest</span>
                  <span>10 the hardest possible</span>
                </div>
              </label>
            )}
            <button type="button" onClick={() => void save()} data-testid="checkin-save" className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted">
              Save the check-in
            </button>
          </div>
        ) : (
          day.score && (
            <div className="space-y-1 text-[11px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">Readiness, 4 best to 28 worst</span>
                <span className="tabular-nums" data-testid="checkin-score">
                  {day.score.total} ({QUALITY[day.score.quality]})
                </span>
              </div>
              <div className="text-muted-foreground" data-testid="checkin-alert">
                {day.alert && day.historyDays >= 14
                  ? day.alert.alertLevel === "normal"
                    ? `Within your usual range (your average is ${day.alert.baselineMean.toFixed(1)}).`
                    : `Worse than usual (${day.alert.zScore.toFixed(1)} standard deviations above your average of ${day.alert.baselineMean.toFixed(1)}).`
                  : `It is compared with your usual range after 14 check-ins (${day.historyDays} so far).`}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (day.answers) setDraft(day.answers);
                  setEditing(true);
                }}
                className="rounded-md border border-border px-2 py-0.5 text-muted-foreground hover:bg-muted"
              >
                Change the answers
              </button>
            </div>
          )
        )}
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-[11px]">
          <span className="text-muted-foreground">Training strain, the 7 days before</span>
          <span className="tabular-nums" data-testid="checkin-strain">
            {day.week.trainingDays === 0
              ? "no training"
              : day.week.strain
                ? `${Math.round(day.week.strain.strain)} (load ${Math.round(day.week.strain.total)}, monotony ${day.week.strain.monotony.toFixed(1)})`
                : `effort missing for ${day.week.trainingDays - day.week.rated} of ${day.week.trainingDays} training days`}
          </span>
        </div>
        {screened ? <ScreeningOutcome r={screened} days={day.screening.intervalDays} /> : day.screening.due && <Screening onDone={setScreened} />}
      </CardContent>
    </Card>
  );
}
