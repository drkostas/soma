"use client";

/**
 * Race results entered by hand, and the form to add one (#1285).
 *
 * Each race counts as a maximal effort in the Banister fit, beside the hard runs found in the Garmin
 * activities. The fit runs with the hourly sync, so the VDOT a new race implies shows at once here,
 * and the current VDOT on the page moves after the next sync.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Medal } from "lucide-react";
import { RACE_DISTANCES, parseTimeStr, timeStr, vdotFromRace } from "banister";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VDOT_MAX, VDOT_MIN } from "@/lib/race-result";

interface RaceResult {
  id: number;
  date: string;
  distanceM: number;
  distanceLabel: string;
  timeSeconds: number;
  name: string | null;
  vdot: number;
}

const OTHER = "other";

function fmtDay(iso: string): string {
  return new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** The browser's calendar date, YYYY-MM-DD. The server checks the race day against its own today. */
function localToday(): string {
  return new Date().toLocaleDateString("en-CA");
}

const inputClass = "bg-background border border-border rounded-md px-2 py-1 text-sm text-foreground";

export function RaceResultsCard({ currentVdot }: { currentVdot: number | null }) {
  const [results, setResults] = useState<RaceResult[] | null>(null);
  const [date, setDate] = useState(localToday);
  const [distance, setDistance] = useState("half");
  const [km, setKm] = useState("");
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/training/race-results", { cache: "no-store" });
      const body = (await res.json()) as { results?: RaceResult[] };
      setResults(body.results ?? []);
    } catch {
      setResults([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The VDOT the typed race implies, shown before it is saved. The server checks it again.
  const preview = useMemo(() => {
    const seconds = parseTimeStr(time);
    const meters = distance === OTHER ? Number(km) * 1000 : RACE_DISTANCES.find((d) => d.key === distance)?.meters;
    if (!seconds || !meters || !Number.isFinite(meters) || meters <= 0) return null;
    const v = vdotFromRace(meters, seconds);
    return Number.isFinite(v) ? v : null;
  }, [time, distance, km]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/training/race-results", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          ...(distance === OTHER ? { distanceKm: km } : { distance }),
          time,
          name,
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "The race was not saved.");
        return;
      }
      setTime("");
      setName("");
      await load();
    } catch {
      setError("The race was not saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    setBusy(true);
    try {
      await fetch(`/api/training/race-results?id=${id}`, { method: "DELETE" });
      setConfirmId(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="race-results-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
          <Medal className="h-4 w-4" style={{ color: "oklch(80% 0.18 87)" }} />
          Race results
        </CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          {results === null ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : results.length === 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="race-results-empty">
              No race results yet. A race you enter counts as an all-out effort when the model sets your VDOT.
            </p>
          ) : (
            <ul className="space-y-2.5" data-testid="race-results-list">
              {results.map((r) => (
                <li key={r.id} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3">
                  <span className="text-sm text-foreground truncate">
                    {r.name ?? r.distanceLabel}
                    {r.name && <span className="ml-2 text-xs text-muted-foreground">{r.distanceLabel}</span>}
                  </span>
                  <span className="text-sm font-mono tabular-nums text-right">{timeStr(r.timeSeconds)}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{fmtDay(r.date)}</span>
                  <span className="flex items-center justify-end gap-2 text-xs text-muted-foreground tabular-nums">
                    VDOT {r.vdot.toFixed(1)}
                    {confirmId === r.id ? (
                      <span className="flex gap-1">
                        <button type="button" className="px-2 py-0.5 rounded-md bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50" disabled={busy} onClick={() => remove(r.id)}>
                          Remove
                        </button>
                        <button type="button" className="px-2 py-0.5 rounded-md border border-border text-foreground" onClick={() => setConfirmId(null)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button type="button" aria-label={`Remove the race of ${fmtDay(r.date)}`} className="hover:text-foreground px-1" onClick={() => setConfirmId(r.id)}>
                        ×
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-muted-foreground/80">
            On a race day the race replaces the run your watch recorded, because the course distance is more exact than GPS.
            The model refits with the hourly sync, so your current VDOT changes after the next one.
          </p>
        </div>

        <form onSubmit={add} className="flex flex-wrap items-end gap-3" data-testid="race-result-form">
          <label className="text-xs text-muted-foreground flex flex-col gap-1">Race day
            <input type="date" value={date} max={localToday()} onChange={(e) => { setDate(e.target.value); setError(null); }} className={inputClass} required />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">Distance
            <select value={distance} onChange={(e) => { setDistance(e.target.value); setError(null); }} className={inputClass} data-testid="race-result-distance">
              {RACE_DISTANCES.map((d) => (
                <option key={d.key} value={d.key}>{d.label}</option>
              ))}
              <option value={OTHER}>Other</option>
            </select>
          </label>
          {distance === OTHER && (
            <label className="text-xs text-muted-foreground flex flex-col gap-1">Kilometres
              <input type="number" step="0.01" min="1.5" max="100" value={km} onChange={(e) => { setKm(e.target.value); setError(null); }} className={`${inputClass} w-24`} required />
            </label>
          )}
          <label className="text-xs text-muted-foreground flex flex-col gap-1">Time
            <input type="text" inputMode="numeric" value={time} onChange={(e) => { setTime(e.target.value); setError(null); }} placeholder="1:43:27" className={`${inputClass} w-24 font-mono`} required data-testid="race-result-time" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">Name (optional)
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="City half marathon" className={`${inputClass} w-44`} />
          </label>
          <button type="submit" className="text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50" disabled={busy} data-testid="race-result-submit">
            {busy ? "Saving…" : "Add race"}
          </button>
          {/* The server's refusal takes the preview's place until the form changes, so the reason shows once. */}
          {error ? (
            <p className="basis-full text-xs text-rose-500 min-h-4" role="alert" data-testid="race-result-error">{error}</p>
          ) : (
            <p className="basis-full text-xs text-muted-foreground tabular-nums min-h-4" data-testid="race-result-preview">
              {preview == null
                ? "Type the time as 43:27 or 1:43:27."
                : preview < VDOT_MIN || preview > VDOT_MAX
                  ? `That would be VDOT ${preview.toFixed(1)}, outside ${VDOT_MIN} to ${VDOT_MAX}. Check the distance and the time.`
                  : `This race means VDOT ${preview.toFixed(1)}${currentVdot ? `. The model's VDOT today is ${currentVdot.toFixed(1)}.` : "."}`}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
