"use client";

import { Plus, X } from "lucide-react";
import { MAX_VARIATIONS, budgetDelta, variationName, variationTotals, type BudgetStatus, type VariationSet } from "macro-engine-core";
import type { PortionResult } from "@/lib/portion-solver";

const DELTA_CLASS: Record<BudgetStatus, string> = {
  on: "bg-green-500/15 text-green-500",
  over: "bg-amber-500/15 text-amber-500",
  under: "bg-muted text-muted-foreground",
};

/**
 * Side-by-side versions of the meal being composed (#1293). With one version there is only the button
 * that starts a comparison. With more, each has a row with its totals and how far it is from the
 * meal's budget, and the one tapped is the one being edited and logged. The rules are
 * macro-engine-core's (meal-variations).
 */
export function VariationStrip({ set, budgetKcal, nameOf, onSwitch, onAdd, onRemove }: {
  set: VariationSet<PortionResult>;
  /** The kcal left for this meal, or null when the slot has no budget. */
  budgetKcal: number | null;
  nameOf: (p: PortionResult) => string;
  onSwitch: (id: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  const { variations, activeId } = set;
  if (variations.length < 2) {
    return (
      <button type="button" onClick={onAdd} data-testid="variation-add" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <Plus className="h-3 w-3" /> Compare with another version
      </button>
    );
  }
  return (
    <div className="space-y-1.5" data-testid="variation-strip">
      <div className="text-xs text-muted-foreground">
        Versions of this meal{budgetKcal !== null ? `, budget ${Math.round(budgetKcal)} kcal` : ""}
      </div>
      {variations.map((v, i) => {
        const active = v.id === activeId;
        const t = variationTotals(v.portions);
        const delta = budgetKcal !== null ? budgetDelta(t.calories, budgetKcal) : null;
        const name = variationName(v, i, nameOf);
        return (
          <div key={v.id} className={`flex items-center rounded-md border ${active ? "border-primary bg-primary/10" : "border-border"}`}>
            <button
              type="button"
              onClick={() => onSwitch(v.id)}
              aria-pressed={active}
              data-testid={`variation-${v.id}`}
              className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{name}</span>
                <span className="block text-[10px] text-muted-foreground tabular-nums">
                  {t.protein}P · {t.carbs}C · {t.fat}F · {t.fiber}Fi
                </span>
              </span>
              <span className="shrink-0 text-xs font-medium tabular-nums">{t.calories} kcal</span>
              {delta && (
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${DELTA_CLASS[delta.status]}`}
                  title={delta.status === "on" ? "Within 50 kcal of the budget" : `${Math.abs(delta.delta)} kcal ${delta.status} the budget`}
                >
                  {delta.label}
                </span>
              )}
            </button>
            <button type="button" onClick={() => onRemove(v.id)} aria-label={`Remove ${name}`} data-testid={`variation-remove-${v.id}`} className="px-2 py-2 text-muted-foreground hover:text-foreground">
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
      {variations.length < MAX_VARIATIONS && (
        <button type="button" onClick={onAdd} data-testid="variation-add" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <Plus className="h-3 w-3" /> Add a version
        </button>
      )}
    </div>
  );
}
