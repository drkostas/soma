"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * The weekly wrap-up, the 30/60/90-day summary, the deficit streak with the milestones, and the
 * year review (#1292), from /api/nutrition/{wrapup,progression,milestones,year-review}. Every
 * figure counts only the days a person logged (lib/reviews), so a period with nothing logged says
 * so rather than showing zeros.
 */

interface Week {
  weekStart: string;
  weekEnd: string;
  daysTotal: number;
  daysClosed: number;
  adherencePct: number;
  avgKcal: number;
  avgProteinG: number;
  avgProteinGPerKg: number | null;
  trainingDays: number;
  weightDeltaKg: number | null;
  grade: string;
  takeaway: string;
}

interface Window {
  windowDays: number;
  daysTotal: number;
  daysClosed: number;
  weightDeltaKg: number | null;
  weightDeltaPerWeek: number | null;
  adherenceAvgPct: number;
  avgDailyDeficit: number;
  trainingDays: number;
}

interface Milestones {
  stats: { streak: number; longestStreak: number; totalMealsLogged: number; daysClosed: number; kgLost: number };
  milestones: { id: string; label: string; achieved: boolean; achievedOn: string | null }[];
}

interface Month {
  month: number;
  daysTracked: number;
  daysClosed: number;
  adherencePct: number;
  avgKcal: number;
  trainingDays: number;
}

interface Year {
  year: number;
  totalDaysTracked: number;
  daysClosed: number;
  overallAdherencePct: number;
  weightDeltaKg: number | null;
  avgKcal: number;
  avgProteinG: number;
  bestStreak: number;
  trainingDaysTotal: number;
  months: Month[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WINDOWS = [30, 60, 90] as const;

function kg(v: number): string {
  if (v === 0) return "no change";
  return `${v < 0 ? "down" : "up"} ${Math.abs(v).toFixed(1)} kg`;
}

/** "11 Dec" from "2026-12-11", read as a calendar date so the time zone cannot move it. */
function shortDate(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums text-right">{value}</span>
    </div>
  );
}

function Section({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0" data-testid={testId}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

function WeekSection({ w }: { w: Week }) {
  return (
    <Section title={`Last 7 days, ${shortDate(w.weekStart)} to ${shortDate(w.weekEnd)}`} testId="review-week">
      {w.daysClosed === 0 ? (
        <p className="text-[11px] text-muted-foreground">No day in these 7 was fully logged, so there is no grade.</p>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <span className="text-2xl font-semibold leading-none tabular-nums" data-testid="review-grade">{w.grade}</span>
            <span className="text-[11px] text-muted-foreground">{w.takeaway}</span>
          </div>
          <Stat label="Days fully logged" value={`${w.daysClosed} of ${w.daysTotal}`} />
          <Stat label="On target (within 10%)" value={`${w.adherencePct}% of fully logged days`} />
          <Stat label="Eaten on average" value={`${w.avgKcal} kcal`} />
          <Stat
            label="Protein on average"
            value={`${w.avgProteinG} g${w.avgProteinGPerKg === null ? "" : ` (${w.avgProteinGPerKg.toFixed(1)} g/kg)`}`}
          />
          <Stat label="Training days" value={String(w.trainingDays)} />
          <Stat label="Weight" value={w.weightDeltaKg === null ? "fewer than 2 weigh-ins" : kg(w.weightDeltaKg)} />
        </>
      )}
    </Section>
  );
}

function WindowSection({ w, days, onPick }: { w: Window | null; days: number; onPick: (d: number) => void }) {
  return (
    <Section title="Over several weeks" testId="review-window">
      <div className="flex gap-1" role="group" aria-label="How many days">
        {WINDOWS.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => onPick(d)}
            aria-pressed={d === days}
            className={`rounded-md border px-2 py-0.5 text-[11px] tabular-nums ${d === days ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
          >
            {d} days
          </button>
        ))}
      </div>
      {w === null ? null : w.daysClosed === 0 ? (
        <p className="text-[11px] text-muted-foreground">No day in the last {w.windowDays} was fully logged.</p>
      ) : (
        <>
          <Stat label="Days fully logged" value={`${w.daysClosed} of ${w.daysTotal}`} />
          <Stat label="On target, on average" value={`${w.adherenceAvgPct}% of fully logged days`} />
          <Stat label="Deficit per logged day" value={`${w.avgDailyDeficit} kcal`} />
          <Stat label="Training days" value={String(w.trainingDays)} />
          <Stat
            label="Weight"
            value={
              w.weightDeltaKg === null
                ? "fewer than 2 weigh-ins"
                : `${kg(w.weightDeltaKg)}${w.weightDeltaPerWeek === null ? "" : `, ${Math.abs(w.weightDeltaPerWeek).toFixed(2)} kg a week`}`
            }
          />
        </>
      )}
    </Section>
  );
}

function MilestoneSection({ m }: { m: Milestones }) {
  return (
    <Section title="Streak and milestones" testId="review-milestones">
      <Stat label="Days in a row that met their deficit" value={`${m.stats.streak} (best ${m.stats.longestStreak})`} />
      <div className="flex flex-wrap gap-1.5 pt-1">
        {m.milestones.map((x) => (
          <span
            key={x.id}
            data-testid={`milestone-${x.id}`}
            title={x.achieved ? (x.achievedOn ? `Reached ${shortDate(x.achievedOn)}` : "Reached before soma kept dates") : "Not reached yet"}
            className={`rounded-full border px-2 py-0.5 text-[10px] ${x.achieved ? "border-primary bg-primary/10 text-foreground" : "border-dashed border-border text-muted-foreground"}`}
          >
            {x.achieved ? "✓ " : ""}
            {x.label}
          </span>
        ))}
      </div>
    </Section>
  );
}

function YearSection({ y }: { y: Year }) {
  return (
    <Section title={`${y.year} so far`} testId="review-year">
      {y.daysClosed === 0 ? (
        <p className="text-[11px] text-muted-foreground">No day in {y.year} was fully logged.</p>
      ) : (
        <>
          <Stat label="Days fully logged" value={`${y.daysClosed} of ${y.totalDaysTracked}`} />
          <Stat label="On target" value={`${y.overallAdherencePct}% of fully logged days`} />
          <Stat label="Eaten on average" value={`${y.avgKcal} kcal, ${y.avgProteinG} g protein`} />
          <Stat label="Longest run of fully logged days" value={String(y.bestStreak)} />
          <Stat label="Training days" value={String(y.trainingDaysTotal)} />
          {y.weightDeltaKg !== null && <Stat label="Weight" value={kg(y.weightDeltaKg)} />}
          <div className="pt-1">
            <div className="text-[10px] text-muted-foreground pb-1">Days fully logged each month</div>
            <div className="grid grid-cols-12 gap-0.5" data-testid="review-year-months">
              {y.months.map((mo) => {
                const share = mo.daysTracked ? mo.daysClosed / mo.daysTracked : 0;
                return (
                  <div
                    key={mo.month}
                    className="flex flex-col items-center gap-0.5"
                    title={
                      mo.daysTracked === 0
                        ? `${MONTHS[mo.month - 1]}, not reached yet`
                        : `${MONTHS[mo.month - 1]}, ${mo.daysClosed} of ${mo.daysTracked} days logged${mo.daysClosed ? `, ${mo.adherencePct}% on target, ${mo.avgKcal} kcal on average` : ""}`
                    }
                  >
                    <div className="flex h-10 w-full items-end rounded-sm bg-muted/40">
                      <div className="w-full rounded-t-[4px] bg-primary" style={{ height: `${Math.round(share * 100)}%` }} />
                    </div>
                    <span className="text-[9px] text-muted-foreground">{MONTHS[mo.month - 1][0]}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </Section>
  );
}

/** One of the review routes, or why it could not be read. */
async function read<T>(path: string): Promise<{ data: T | null; error: string | null }> {
  const r = await fetch(path, { cache: "no-store" });
  if (r.ok) return { data: (await r.json()) as T, error: null };
  return { data: null, error: `Could not read ${path.split("?")[0].split("/").pop()} (${r.status})` };
}

export function ReviewsCard() {
  const [week, setWeek] = useState<Week | null>(null);
  const [win, setWin] = useState<Window | null>(null);
  const [days, setDays] = useState<number>(30);
  const [miles, setMiles] = useState<Milestones | null>(null);
  const [year, setYear] = useState<Year | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [w, m, y] = await Promise.all([
      read<Week>("/api/nutrition/wrapup"),
      read<Milestones>("/api/nutrition/milestones"),
      read<Year>("/api/nutrition/year-review"),
    ]);
    setWeek(w.data);
    setMiles(m.data);
    setYear(y.data);
    const failed = [w, m, y].find((x) => x.error !== null);
    if (failed) setError(failed.error);
  }, []);

  const loadWindow = useCallback(async (n: number) => {
    const r = await read<Window>(`/api/nutrition/progression?window=${n}`);
    setWin(r.data);
    if (r.error !== null) setError(r.error);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; every setState it causes runs after the responses.
    void load();
  }, [load]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch for the chosen window; its setState calls run after the response.
    void loadWindow(days);
  }, [loadWindow, days]);

  if (!week && !miles && !year && !error) return null;
  return (
    <Card data-testid="reviews-card">
      <CardContent className="py-3 space-y-3">
        <div className="text-xs font-medium text-muted-foreground">How it went</div>
        <p className="text-[10px] text-muted-foreground">
          A day is fully logged when you closed it, or when every meal in it was logged or skipped.
        </p>
        {error && <p className="text-[11px] text-amber-500">{error}</p>}
        {week && <WeekSection w={week} />}
        <WindowSection w={win} days={days} onPick={setDays} />
        {miles && <MilestoneSection m={miles} />}
        {year && <YearSection y={year} />}
      </CardContent>
    </Card>
  );
}
