"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dumbbell, RotateCcw } from "lucide-react";

interface ExerciseRow {
  name: string;
  count: number;
  category: number;
  categoryName: string;
  custom: boolean;
}

interface Overview {
  exercises: ExerciseRow[];
  unmapped: Array<{ name: string; count: number }>;
  otherMappings: Array<{ name: string; category: number; categoryName: string }>;
  workouts: number;
  categories: Array<{ id: number; name: string }>;
}

const UNKNOWN = 65534;
const FIRST_ROWS = 8;

/**
 * Which Garmin exercise category each Hevy exercise reaches Garmin as (#1278). The list is every
 * exercise in the stored workouts, most used first. Choosing a category saves the user's own
 * mapping, which uploads and merges use from the next sync on; removing it goes back to
 * hevy2garmin's built-in tables.
 */
export function ExerciseMappingsCard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/connections/exercise-mappings", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(name: string, category: number) {
    setBusy(name);
    try {
      const res = await fetch("/api/connections/exercise-mappings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hevy_name: name, category }),
      });
      if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Not saved");
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function remove(name: string) {
    setBusy(name);
    try {
      const res = await fetch(`/api/connections/exercise-mappings?name=${encodeURIComponent(name)}`, { method: "DELETE" });
      if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Not removed");
      await load();
    } finally {
      setBusy(null);
    }
  }

  const rows = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase();
    // Unknown first, so what needs a mapping is never below the fold.
    const sorted = [...data.exercises].sort(
      (a, b) => Number(b.category === UNKNOWN) - Number(a.category === UNKNOWN) || b.count - a.count,
    );
    return q ? sorted.filter((r) => r.name.toLowerCase().includes(q)) : sorted;
  }, [data, filter]);
  const visible = showAll || filter ? rows : rows.slice(0, FIRST_ROWS);
  const yours = data ? data.exercises.filter((r) => r.custom).length + data.otherMappings.length : 0;

  return (
    <Card className="mb-8">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Dumbbell className="h-5 w-5 text-primary" />
            <CardTitle className="text-[1rem]">Exercise mappings</CardTitle>
          </div>
          {data && (
            <div className="flex items-center gap-2 text-xs">
              <Badge variant={data.unmapped.length ? "outline" : "secondary"} className={data.unmapped.length ? "border-amber-500/50 text-amber-400" : ""}>
                {data.unmapped.length
                  ? `${data.unmapped.length} ${data.unmapped.length === 1 ? "reaches" : "reach"} Garmin as Unknown`
                  : "All mapped"}
              </Badge>
              <Badge variant="secondary">{yours} yours</Badge>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          The Garmin exercise each Hevy exercise is uploaded as. Pick another category to use your own mapping from the next sync.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
        {!data && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
        {data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {data.exercises.length} exercises across {data.workouts} workouts
              </span>
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Find an exercise"
                aria-label="Find an exercise"
                className="w-48 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-1.5 pr-3 font-normal">Hevy exercise</th>
                    <th className="hidden py-1.5 pr-3 text-right font-normal sm:table-cell">Times</th>
                    <th className="py-1.5 pr-3 font-normal">Garmin category</th>
                    <th className="py-1.5 font-normal sm:w-28" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.name} className="border-b border-border/50 last:border-0">
                      <td className="py-1.5 pr-3">{r.name}</td>
                      <td className="hidden py-1.5 pr-3 text-right tabular-nums text-muted-foreground sm:table-cell">{r.count}</td>
                      <td className="py-1.5 pr-3">
                        <select
                          value={r.category}
                          disabled={busy === r.name}
                          onChange={(e) => void save(r.name, Number(e.target.value))}
                          aria-label={`Garmin category for ${r.name}`}
                          className={`max-w-[8.5rem] rounded-md border bg-background px-2 py-1 text-xs sm:max-w-none ${r.category === UNKNOWN ? "border-amber-500/60 text-amber-400" : "border-border text-foreground"}`}
                        >
                          {data.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1.5 text-right">
                        {r.custom ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy === r.name}
                            onClick={() => void remove(r.name)}
                            className="h-7 whitespace-nowrap px-2 text-xs"
                            title="Go back to hevy2garmin's built-in mapping"
                            aria-label={`Use the built-in mapping for ${r.name}`}
                          >
                            <RotateCcw className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
                            <span className="hidden sm:inline">Use built-in</span>
                          </Button>
                        ) : (
                          <span className="hidden whitespace-nowrap text-xs text-muted-foreground sm:inline">built-in</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!filter && rows.length > FIRST_ROWS && (
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show fewer" : `Show all ${rows.length}`}
              </Button>
            )}
            {data.otherMappings.length > 0 && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>Your mappings for exercises not in these workouts</p>
                {data.otherMappings.map((m) => (
                  <div key={m.name} className="flex items-center justify-between gap-2">
                    <span className="text-foreground">{m.name}</span>
                    <span className="flex items-center gap-2">
                      {m.categoryName}
                      <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={busy === m.name} onClick={() => void remove(m.name)}>
                        Remove
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
