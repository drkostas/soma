"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Injury nutrition (#1290), from /api/nutrition/injury. Shown in the injured diet mode, or while an
 * injury is logged and not marked recovered. It gives the protein per kg for the injury's type and
 * the supplements its module names, as guidance, and leaves the day's targets as they are.
 */

type InjuryType = "default" | "immobilization" | "acl" | "severe" | "tendon" | "concussion" | "bone" | "strain";

interface State {
  mode: string;
  active: {
    injury: { id: number; injuryDate: string; type: InjuryType; notes: string | null };
    phase: "acute" | "subacute" | "chronic";
    daysSince: number;
    proteinGPerKg: number;
    proteinG: number | null;
    module: { label: string; supplements: string[]; rationale: string };
  } | null;
}

const TYPE_NAME: Record<InjuryType, string> = {
  strain: "Muscle strain",
  tendon: "Tendon or ligament",
  bone: "Broken bone",
  concussion: "Concussion",
  immobilization: "Immobilised (cast, brace or bed rest)",
  acl: "ACL or knee ligament repair",
  severe: "Severe injury or surgery",
  default: "Another injury",
};

const PHASE_NAME = {
  acute: "Acute, the first 10 days",
  subacute: "Healing, up to 6 weeks",
  chronic: "Long-term, past 6 weeks",
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

export function InjuryCard({ today }: { today: string }) {
  const [state, setState] = useState<State | null>(null);
  const [type, setType] = useState<InjuryType>("strain");
  const [date, setDate] = useState<string>(today);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/nutrition/injury", { cache: "no-store" });
    if (r.ok) setState((await r.json()) as State);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const send = useCallback(
    async (init: RequestInit) => {
      setBusy(true);
      setError(null);
      try {
        const r = await fetch("/api/nutrition/injury", init);
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { error?: string };
          setError(j.error ?? `Could not save (${r.status})`);
          return;
        }
        setNotes("");
        await refresh();
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  if (!state || (state.mode !== "injured" && !state.active)) return null;
  const a = state.active;
  return (
    <Card data-testid="injury-card">
      <CardContent className="py-3 space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Injury</div>
        {error && <p className="text-[11px] text-amber-500">{error}</p>}
        {a ? (
          <>
            <div className="flex items-baseline justify-between gap-3 text-[11px]">
              <span>
                {TYPE_NAME[a.injury.type]}
                {a.injury.notes ? <span className="text-muted-foreground">, {a.injury.notes}</span> : null}
              </span>
              <span className="text-muted-foreground tabular-nums">since {shortDate(a.injury.injuryDate)}</span>
            </div>
            <div className="text-[11px] text-muted-foreground" data-testid="injury-phase">
              {PHASE_NAME[a.phase]} (day {a.daysSince + 1})
            </div>
            <div className="flex items-baseline justify-between gap-3 text-[11px]">
              <span className="text-muted-foreground">Protein, at least</span>
              <span className="tabular-nums" data-testid="injury-protein">
                {a.proteinGPerKg} g per kg{a.proteinG !== null ? ` (${a.proteinG} g)` : ""}
              </span>
            </div>
            <div className="text-[11px]">
              <span className="text-muted-foreground">{a.module.label}. </span>
              {a.module.supplements.length > 0 ? `Supplements that help, ${a.module.supplements.join(" and ")}. ` : ""}
              <span className="text-muted-foreground">{a.module.rationale}</span>
            </div>
            <p className="text-[10px] text-muted-foreground" data-testid="injury-floor-note">
              {state.mode === "injured"
                ? "Guidance only. The day's targets stay as they are, and the injured mode's energy floor is already in them."
                : "Guidance only. The day's targets stay as they are. The injured diet mode would also raise the energy floor while you heal."}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void send({ method: "DELETE" })}
              data-testid="injury-recovered"
              className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
            >
              Mark recovered
            </button>
          </>
        ) : (
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void send({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ type, injury_date: date, notes }),
              });
            }}
          >
            <p className="text-[11px] text-muted-foreground">You are in the injured mode. Say what the injury is for protein and supplement guidance.</p>
            <label className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-muted-foreground">What</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as InjuryType)}
                data-testid="injury-type"
                className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
              >
                {(Object.keys(TYPE_NAME) as InjuryType[]).map((t) => (
                  <option key={t} value={t}>
                    {TYPE_NAME[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-muted-foreground">When</span>
              <input
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-muted-foreground">Note</span>
              <input
                type="text"
                value={notes}
                maxLength={500}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="left calf"
                className="w-40 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              data-testid="injury-save"
              className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
            >
              Save the injury
            </button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
