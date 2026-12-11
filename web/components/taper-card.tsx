"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Race-taper guidance (#1290), from /api/nutrition/taper. Shown only in the two weeks before the
 * current plan's race and the week after it. The numbers are guidance and the day's targets stay as
 * they are, which the card says in words.
 */

type Phase = "volume_taper" | "intensity_taper" | "glycogen_loading" | "race_day" | "recovery";

interface Taper {
  raceDate: string;
  daysToRace: number;
  phase: Phase;
  carbGPerKg: number;
  proteinGPerKg: number;
  carbG: number | null;
  proteinG: number | null;
  weightKg: number | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const PHASE: Record<Phase, { name: string; what: string }> = {
  volume_taper: { name: "Taper", what: "Training volume comes down over the two weeks before the race." },
  intensity_taper: { name: "Final week", what: "Keep some race pace, with less volume, and eat more carbs." },
  glycogen_loading: { name: "Carb loading", what: "The last 3 days fill the muscles' glycogen for race day." },
  race_day: { name: "Race day", what: "Carbs before and during the race." },
  recovery: { name: "Recovery week", what: "Refill glycogen and repair muscle after the race." },
};

function when(t: Taper): string {
  const d = `${Number(t.raceDate.slice(8, 10))} ${MONTHS[Number(t.raceDate.slice(5, 7)) - 1]}`;
  if (t.daysToRace === 0) return `Race today, ${d}`;
  if (t.daysToRace > 0) return `Race on ${d}, in ${t.daysToRace} day${t.daysToRace === 1 ? "" : "s"}`;
  const ago = -t.daysToRace;
  return `Race was on ${d}, ${ago} day${ago === 1 ? "" : "s"} before this day`;
}

export function TaperCard({ date }: { date?: string }) {
  const [taper, setTaper] = useState<Taper | null>(null);
  useEffect(() => {
    void fetch(`/api/nutrition/taper${date ? `?date=${date}` : ""}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { taper: null }))
      .then((j: { taper: Taper | null }) => setTaper(j.taper));
  }, [date]);

  if (!taper) return null;
  const p = PHASE[taper.phase];
  return (
    <Card data-testid="taper-card">
      <CardContent className="py-3 space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-xs font-medium text-muted-foreground">{p.name}</div>
          <div className="text-[11px] text-muted-foreground">{when(taper)}</div>
        </div>
        <p className="text-[11px]">{p.what}</p>
        <div className="space-y-0.5 text-[11px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground">Carbs</span>
            <span className="tabular-nums" data-testid="taper-carbs">
              {taper.carbGPerKg} g per kg{taper.carbG !== null ? ` (${taper.carbG} g)` : ""}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground">Protein, at least</span>
            <span className="tabular-nums" data-testid="taper-protein">
              {taper.proteinGPerKg} g per kg{taper.proteinG !== null ? ` (${taper.proteinG} g)` : ""}
            </span>
          </div>
        </div>
        <p className="text-[10px] text-muted-foreground">
          Guidance only. The day&apos;s targets stay as they are.
          {taper.weightKg === null ? " With no weigh-in, the grams are not worked out." : ""}
        </p>
      </CardContent>
    </Card>
  );
}
