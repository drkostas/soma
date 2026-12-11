"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * A weigh-in typed by hand (#1293). It goes through the same route as the phone's scale readings
 * (/api/health/weight), with the source `SOMA_TYPED`, so it is judged by the same plausibility rules
 * and sent to Garmin by the sync like a scale reading. A day Garmin already has a weigh-in for is
 * not given a second one.
 */
export function WeighInForm({ today, onSaved }: { today: string; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [kg, setKg] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    const weightKg = Number(kg.replace(",", "."));
    if (!Number.isFinite(weightKg) || weightKg <= 0) return setNote({ ok: false, text: "Type the weight in kg, like 74.4." });
    setBusy(true);
    // Today's weigh-in is stamped now; an earlier day's at 08:00 in this browser's zone, when the scale is usually read.
    const at = date === today ? new Date().toISOString() : new Date(`${date}T08:00:00`).toISOString();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const r = await fetch("/api/health/weight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tz, readings: [{ at, weightKg, source: "SOMA_TYPED" }] }),
    });
    const j = (await r.json().catch(() => ({}))) as { stored?: number; already?: number; refused?: string[]; error?: string };
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: j.error ?? `Could not save it (${r.status}).` });
    if (j.refused?.length) return setNote({ ok: false, text: `Not saved, because ${j.refused[0]}.` });
    if (j.stored) {
      setNote({ ok: true, text: `Saved ${weightKg} kg for ${date}. The next sync sends it to Garmin.` });
      setKg("");
      onSaved?.();
    } else setNote({ ok: true, text: `${weightKg} kg for ${date} was already saved.` });
  };

  return (
    <Card data-testid="weigh-in-card">
      <CardContent className="space-y-2 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-xs font-medium text-muted-foreground">Weigh-in</div>
          {!open && (
            <button type="button" onClick={() => setOpen(true)} data-testid="weigh-in-open" className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted">
              Type a weigh-in
            </button>
          )}
        </div>
        {open && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <input
              inputMode="decimal"
              value={kg}
              placeholder="kg"
              onChange={(e) => setKg(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void save()}
              data-testid="weigh-in-kg"
              className="w-20 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-right text-foreground"
            />
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              data-testid="weigh-in-date"
              className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
            />
            <button type="button" disabled={busy} onClick={() => void save()} data-testid="weigh-in-save" className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">
              {busy ? "Saving" : "Save"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              Close
            </button>
          </div>
        )}
        {note && (
          <p className={`text-[11px] ${note.ok ? "text-muted-foreground" : "text-amber-500"}`} data-testid="weigh-in-note">
            {note.text}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
