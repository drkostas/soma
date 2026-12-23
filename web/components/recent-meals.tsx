"use client";

import { useState } from "react";
import { History } from "lucide-react";
import type { RecentMealView } from "@/lib/recent-meals";

/**
 * The meals eaten lately in this slot (#1293), the most frequent first. One tap logs the meal again
 * with the same foods and portions, through /api/nutrition/recent-meals.
 */
export function RecentMeals({ meals, date, slot, limit, onLogged }: {
  meals: RecentMealView[];
  date: string;
  slot: string;
  limit: number;
  /** The new meal's id and name. */
  onLogged: (id: number, name: string) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (meals.length === 0) return null;

  const again = async (m: RecentMealView) => {
    setBusy(m.id);
    setError(null);
    try {
      const r = await fetch("/api/nutrition/recent-meals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: m.id, date, meal_slot: slot }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: number; error?: string };
      if (r.ok && j.id !== undefined) return onLogged(j.id, m.name);
      setError(j.error ?? `Could not log it (${r.status}).`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-1" data-testid={`recent-${slot}`}>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <History className="h-3 w-3" /> Recent, tap to log again
      </div>
      {meals.slice(0, limit).map((m) => (
        <button
          key={m.id}
          type="button"
          disabled={busy !== null}
          onClick={() => void again(m)}
          data-testid={`recent-meal-${m.id}`}
          className="flex w-full items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-left hover:bg-muted/50 disabled:opacity-50"
        >
          <span className="min-w-0">
            <span className="line-clamp-2 text-sm">{m.name}</span>
            <span className="block text-[10px] text-muted-foreground tabular-nums">
              {m.protein}P · {m.carbs}C · {m.fat}F{m.count > 1 ? ` · eaten ${m.count} times` : ""}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium tabular-nums">{busy === m.id ? "Logging..." : `${m.calories} kcal`}</span>
        </button>
      ))}
      {error && <div className="text-xs text-red-500">{error}</div>}
    </div>
  );
}
