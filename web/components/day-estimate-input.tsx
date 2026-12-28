"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The person's own estimate of a day they did not log (#1293), from /api/nutrition/day-estimate.
 * Shown under the day's deficit when the day is not fully logged. The estimate replaces the intake
 * the scale would spread over the day, and it is never counted as a logged day or as protein, carbs
 * and fat. `onChanged` lets the page read the day's numbers again.
 */
export function DayEstimateInput({ date, onChanged }: { date: string; onChanged?: () => void }) {
  const [kcal, setKcal] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/nutrition/day-estimate?date=${date}`, { cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as { kcal?: number | null };
    setKcal(r.ok ? (j.kcal ?? null) : null);
  }, [date]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch for the shown day; every setState it causes runs after the response.
    void load();
  }, [load]);

  const save = async () => {
    const n = Number(draft.replace(/[,\s]/g, ""));
    if (!Number.isFinite(n) || n < 0) return setError("Type the calories as a number, like 2400.");
    const r = await fetch("/api/nutrition/day-estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, kcal: n }),
    });
    const j = (await r.json().catch(() => ({}))) as { kcal?: number; error?: string };
    if (!r.ok) return setError(j.error ?? `Could not save it (${r.status}).`);
    setKcal(j.kcal ?? n);
    setEditing(false);
    setError(null);
    onChanged?.();
  };

  const remove = async () => {
    await fetch(`/api/nutrition/day-estimate?date=${date}`, { method: "DELETE" });
    setKcal(null);
    onChanged?.();
  };

  if (!editing) {
    return (
      <div className="text-[10px] text-center text-muted-foreground" data-testid="day-estimate">
        {kcal !== null ? (
          <>
            Your estimate for this day is {kcal.toLocaleString("en-US")} kcal.{" "}
            <button type="button" className="underline" onClick={() => { setDraft(String(kcal)); setEditing(true); }}>
              Change
            </button>{" "}
            <button type="button" className="underline" onClick={() => void remove()} data-testid="day-estimate-remove">
              Remove
            </button>
          </>
        ) : (
          <button type="button" className="underline" onClick={() => setEditing(true)} data-testid="day-estimate-open">
            Didn&apos;t log this day? Type about how many calories you ate.
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center gap-1.5 text-[11px]" data-testid="day-estimate-form">
      <input
        inputMode="numeric"
        value={draft}
        placeholder="kcal"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void save()}
        data-testid="day-estimate-kcal"
        className="w-20 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-right text-foreground"
      />
      <span className="text-muted-foreground">kcal</span>
      <button type="button" onClick={() => void save()} data-testid="day-estimate-save" className="rounded-md border border-border px-2 py-0.5 hover:bg-muted">
        Save
      </button>
      <button type="button" onClick={() => setEditing(false)} className="text-muted-foreground hover:text-foreground">
        Cancel
      </button>
      {error && <span className="text-amber-500">{error}</span>}
    </div>
  );
}
