"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * A day's water and sodium (#1290), from /api/nutrition/hydration. The bar is the day's effective
 * water (what was drunk, less 10 mL per gram of alcohol and half a mL per mg of caffeine past 500)
 * against 28 mL per kg of body weight. The sodium target grows with the sweat Garmin estimated for
 * the day's activities. Food's sodium is not tracked, so the card never shows a sodium intake, only
 * what was added to drinks.
 */

type Kind = "water" | "coffee" | "tea";

interface Entry {
  id: number;
  loggedAt: string;
  kind: Kind;
  volumeMl: number;
  caffeineMg: number;
  sodiumMg: number;
}

interface Day {
  date: string;
  entries: Entry[];
  alcohol: { name: string; volumeMl: number; ethanolG: number }[];
  totals: { volumeMl: number; ethanolG: number; caffeineMg: number; effectiveMl: number };
  addedSodiumMg: number;
  sweatMl: number | null;
  weightKg: number | null;
  water: { beverageMl: number; totalMl: number } | null;
  sodiumTargetMg: number;
  lowSodium: { hours: number; waterMlPerHour: number; sodiumMgPerHour: number } | null;
}

const QUICK: { kind: Kind; ml: number; label: string }[] = [
  { kind: "water", ml: 250, label: "Glass of water" },
  { kind: "water", ml: 500, label: "Bottle of water" },
  { kind: "coffee", ml: 250, label: "Coffee" },
  { kind: "tea", ml: 250, label: "Tea" },
];

const KIND_NAME: Record<Kind, string> = { water: "Water", coffee: "Coffee", tea: "Tea" };

function ml(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(2).replace(/0$/, "")} L` : `${v} mL`;
}

function time(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function HydrationCard({ date }: { date?: string }) {
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sodium, setSodium] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const query = date ? `?date=${date}` : "";

  const refresh = useCallback(async () => {
    const r = await fetch(`/api/nutrition/hydration${query}`, { cache: "no-store" });
    if (r.ok) {
      setDay((await r.json()) as Day);
      setError(null);
    } else setError(`Could not read the water log (${r.status})`);
  }, [query]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const log = useCallback(
    async (kind: Kind, volumeMl: number) => {
      setBusy(true);
      try {
        const sodiumMg = sodium.trim() === "" ? 0 : Number(sodium);
        const r = await fetch("/api/nutrition/hydration", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, volume_ml: volumeMl, sodium_mg: sodiumMg, ...(date ? { date } : {}) }),
        });
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { error?: string };
          setError(j.error ?? `Could not log the drink (${r.status})`);
          return;
        }
        setSodium("");
        await refresh();
      } finally {
        setBusy(false);
      }
    },
    [date, sodium, refresh],
  );

  const remove = useCallback(
    async (id: number) => {
      setBusy(true);
      try {
        await fetch(`/api/nutrition/hydration?id=${id}`, { method: "DELETE" });
        await refresh();
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  if (!day && !error) return null;
  const target = day?.water?.beverageMl ?? null;
  const pct = day && target ? Math.min(100, Math.round((day.totals.effectiveMl / target) * 100)) : 0;
  const lessMl = day ? day.totals.volumeMl - day.totals.effectiveMl : 0;

  return (
    <Card data-testid="hydration-card">
      <CardContent className="py-3 space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-xs font-medium text-muted-foreground">Water</div>
          {day && (
            <div className="text-[11px] tabular-nums" data-testid="hydration-total">
              {ml(day.totals.effectiveMl)}
              {target !== null && <span className="text-muted-foreground"> of {ml(target)}</span>}
            </div>
          )}
        </div>
        {error && <p className="text-[11px] text-amber-500">{error}</p>}
        {day && (
          <>
            {target !== null ? (
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-label="Water drunk against the day's target"
              >
                <div className="h-full rounded-full bg-sky-500" style={{ width: `${pct}%` }} />
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">No weigh-in yet, so there is no water target (it is 28 mL per kg).</p>
            )}
            {day.water && day.weightKg !== null && (
              <p className="text-[10px] text-muted-foreground" data-testid="hydration-target-why">
                {ml(day.water.beverageMl)} to drink is 28 mL per kg at {day.weightKg} kg. Food brings it to about {ml(day.water.totalMl)} in all.
              </p>
            )}
            {lessMl > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {ml(day.totals.volumeMl)} drunk, {ml(lessMl)} less for{" "}
                {[day.totals.ethanolG > 0 ? `${day.totals.ethanolG} g of alcohol` : null, day.totals.caffeineMg > 500 ? `caffeine past 500 mg (${day.totals.caffeineMg} mg)` : null]
                  .filter(Boolean)
                  .join(" and ")}
                .
              </p>
            )}

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Log a drink">
              {QUICK.map((q) => (
                <button
                  key={`${q.kind}-${q.ml}`}
                  type="button"
                  disabled={busy}
                  onClick={() => void log(q.kind, q.ml)}
                  data-testid={`hydration-add-${q.kind}-${q.ml}`}
                  className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
                >
                  + {q.label} <span className="text-muted-foreground tabular-nums">{q.ml} mL</span>
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
              Sodium added to the next drink, mg
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={50}
                value={sodium}
                onChange={(e) => setSodium(e.target.value)}
                placeholder="0"
                data-testid="hydration-sodium"
                className="w-20 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-right tabular-nums text-foreground"
              />
            </label>

            {(day.entries.length > 0 || day.alcohol.length > 0) && (
              <ul className="space-y-0.5" data-testid="hydration-entries">
                {day.entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 text-[11px]">
                    <span>
                      <span className="text-muted-foreground tabular-nums">{time(e.loggedAt)}</span> {KIND_NAME[e.kind]} {ml(e.volumeMl)}
                      {e.caffeineMg > 0 && <span className="text-muted-foreground">, {e.caffeineMg} mg caffeine</span>}
                      {e.sodiumMg > 0 && <span className="text-muted-foreground">, {e.sodiumMg} mg sodium</span>}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(e.id)}
                      aria-label={`Remove ${KIND_NAME[e.kind]} ${ml(e.volumeMl)}`}
                      className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </li>
                ))}
                {day.alcohol.map((a, i) => (
                  <li key={`alcohol-${i}`} className="text-[11px]">
                    {a.name} {ml(a.volumeMl)} <span className="text-muted-foreground">from the drinks log, {a.ethanolG} g alcohol</span>
                  </li>
                ))}
              </ul>
            )}

            {day.lowSodium && (
              <p className="text-[11px] text-amber-500" role="status" data-testid="hydration-low-sodium">
                You logged {ml(day.lowSodium.waterMlPerHour)} and {day.lowSodium.sodiumMgPerHour} mg of sodium an hour during {day.lowSodium.hours} hours of activity. That much water with little salt can make the sodium in the blood too low. Drink less an hour or add salt. Sodium from food is not counted here.
              </p>
            )}

            <div className="space-y-0.5 border-t border-border pt-2" data-testid="hydration-sodium-target">
              <div className="flex items-baseline justify-between gap-3 text-[11px]">
                <span className="text-muted-foreground">Sodium target</span>
                <span className="tabular-nums">{day.sodiumTargetMg.toLocaleString("en-US")} mg</span>
              </div>
              <p className="text-[10px] text-muted-foreground">
                {day.sweatMl === null
                  ? "1,500 mg at rest. Garmin has no sweat figure for this day yet."
                  : day.sweatMl === 0
                    ? "1,500 mg at rest, with no sweat from an activity on this day."
                    : `1,500 mg at rest plus 950 mg per litre of the ${ml(day.sweatMl)} Garmin estimates your activities sweated.`}{" "}
                Food&apos;s sodium is not tracked, so only sodium added to drinks is counted
                {day.addedSodiumMg > 0 ? ` (${day.addedSodiumMg.toLocaleString("en-US")} mg so far)` : ""}.
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
