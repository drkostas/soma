"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** One mode as /api/nutrition/mode describes it (lib/diet-mode's ModeOption). */
interface ModeOption {
  mode: string;
  label: string;
  tagline: string;
  description: string;
  rules: string[];
  current: boolean;
  allowed: boolean;
  reasonText: string | null;
  maxDurationDays: number | null;
  /** The mode's own number (lib/diet-mode, from macro-engine-core's MODE_CALORIE_RULES). */
  calories?: { label: string; unit: string; min: number; max: number; default: number; value: number; explanation: string };
}

/** "800 kcal/day", "+2% of TDEE", "100 kcal/week". */
function numberText(c: NonNullable<ModeOption["calories"]>): string {
  if (c.unit === "% of TDEE") return `${c.value > 0 ? "+" : ""}${c.value}% of TDEE`;
  return `${c.value} ${c.unit}`;
}

interface ModeResponse {
  state: { current: string; since: string | null; daysInMode: number | null; maxDurationDays: number | null; overLimitDays: number | null };
  tier: string | null;
  body: { bodyFatPct: number | null; bodyFatSource: "measured" | "profile" | null; weightKg: number; ffmKg: number | null } | null;
  options: ModeOption[] | null;
  rails?: {
    rate: { status: string; rate7DayPct: number | null; softCap: number | null; hardCap: number | null; cutStartKnown: boolean };
    protein: { status: string; floorG: number | null; daysBelowFloor: number | null; daysCounted: number };
    counter: { status: string; days: number | null; thresholds: { softWarnDays: number; strongRecommendDays: number; hardStopDays: number } | null; daysCounted: number };
    plateau?: { status: string; type: string | null; daysStalled: number; slopeKgPerWk: number | null };
    refeed?: { pressure: number | null; suggested: boolean; targets: { kcal: number; proteinG: number; carbsG: number; fatG: number } | null };
  };
}

type Tone = "ok" | "warn" | "muted";

/** The three rails as lines of words, each with how much to worry. */
function railLines(r: NonNullable<ModeResponse["rails"]>): { label: string; text: string; tone: Tone }[] {
  const lines: { label: string; text: string; tone: Tone }[] = [];
  const rate = r.rate;
  if (rate.status !== "not_cutting") {
    const pct = rate.rate7DayPct === null ? null : `${rate.rate7DayPct < 0 ? "losing" : "gaining"} ${Math.abs(rate.rate7DayPct).toFixed(2)}% of body weight a week`;
    const text =
      rate.status === "unknown" ? "too few weigh-ins in the last 7 days to tell"
      : rate.status === "suppressed" ? `${pct}, not judged in the first 14 days of a cut`
      : rate.status === "red" ? `${pct}, over the ${rate.hardCap}% cap for two weeks`
      : rate.status === "yellow" ? `${pct}, over the ${rate.softCap}% a week the tier advises`
      : `${pct}, within the ${rate.softCap}% a week the tier advises`;
    lines.push({ label: "Weekly loss", text, tone: rate.status === "red" || rate.status === "yellow" ? "warn" : rate.status === "green" ? "ok" : "muted" });
  }
  const p = r.protein;
  lines.push({
    label: "Protein floor",
    text: p.status === "unknown"
      ? "no fully logged day in the last 7"
      : p.status === "amber"
        ? `${p.daysBelowFloor} days in a row under ${p.floorG} g`
        : `met (${p.floorG} g) on the last logged ${p.daysCounted === 1 ? "day" : "days"}`,
    tone: p.status === "amber" ? "warn" : p.status === "green" ? "ok" : "muted",
  });
  const c = r.counter;
  lines.push({
    label: "Deficit days",
    text: c.status === "unknown" || c.days === null || !c.thresholds
      ? "no fully logged days in the current run"
      : `${c.days} of a logged cut; a break is advised from ${c.thresholds.softWarnDays} and needed by ${c.thresholds.hardStopDays}`,
    tone: c.status === "warn" || c.status === "strong" || c.status === "hard_stop" ? "warn" : c.status === "green" ? "ok" : "muted",
  });
  const pl = r.plateau;
  if (pl) {
    const why: Record<string, string> = {
      water: "probably water held back",
      intake_creep: "probably more eaten than logged",
      adaptation: "the body adapting to the cut",
    };
    lines.push({
      label: "Plateau",
      text: pl.status === "unknown"
        ? "needs 3 weeks of weigh-ins and logged days to judge"
        : pl.status === "plateau"
          ? `weight flat for ${pl.daysStalled} days, ${why[pl.type ?? ""] ?? "cause unknown"}`
          : pl.status === "recomp"
            ? "weight flat while strength rises, which is recomposition"
            : `none, weight moving ${Math.abs(pl.slopeKgPerWk ?? 0).toFixed(2)} kg a week`,
      tone: pl.status === "plateau" ? "warn" : pl.status === "unknown" ? "muted" : "ok",
    });
  }
  const rf = r.refeed;
  if (rf && rf.pressure !== null) {
    const t = rf.targets;
    lines.push({
      label: "Refeed",
      text: rf.suggested
        ? `pressure ${rf.pressure} of 100, a refeed day is suggested${t ? ` (${t.kcal} kcal, ${t.proteinG} g protein, ${t.carbsG} g carbs, ${t.fatG} g fat)` : ""}`
        : `pressure ${rf.pressure} of 100, no refeed needed`,
      tone: rf.suggested ? "warn" : "ok",
    });
  }
  return lines;
}

/** "since 1 Sep, 100 days, 16 past the 84-day limit", or what is known of it. */
function durationText(s: ModeResponse["state"]): string | null {
  if (s.since === null || s.daysInMode === null) return s.maxDurationDays ? `limit ${s.maxDurationDays} days` : null;
  const since = new Date(`${s.since}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  let text = `since ${since}, ${s.daysInMode} ${s.daysInMode === 1 ? "day" : "days"}`;
  if (s.maxDurationDays) {
    text += s.overLimitDays ? `, ${s.overLimitDays} past the ${s.maxDurationDays}-day limit` : ` of at most ${s.maxDurationDays}`;
  }
  return text;
}

function bodyText(b: ModeResponse["body"], tier: string | null): string | null {
  if (!b || b.bodyFatPct === null) return null;
  return `Body fat ${b.bodyFatPct}% (${b.bodyFatSource === "measured" ? "from your last measurement" : "the profile's estimate"}) at ${b.weightKg} kg${b.ffmKg ? `, fat-free mass ${b.ffmKg} kg` : ""}${tier ? `, tier ${tier}` : ""}`;
}

/**
 * The diet mode (#1289): which one is in force and for how long, and the others, each with the
 * reason when it cannot be chosen now. The modes and their rules come from macro-engine-core.
 */
export function DietModeCard({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<ModeResponse | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r = await fetch("/api/nutrition/mode", { cache: "no-store" });
    if (r.ok) setData((await r.json()) as ModeResponse);
    else setMessage({ tone: "error", text: `Could not read the diet mode (${r.status})` });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = useCallback(async (mode: string, label: string) => {
    setSaving(mode);
    setMessage(null);
    try {
      const r = await fetch("/api/nutrition/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const body = await r.json();
      if (!r.ok) {
        setMessage({ tone: "error", text: body.error ?? "The switch was refused" });
        return;
      }
      setData(body as ModeResponse);
      setMessage({ tone: "ok", text: `Switched to ${label}` });
      onChanged?.();
    } finally {
      setSaving(null);
    }
  }, [onChanged]);

  const saveNumber = useCallback(async (mode: string, label: string, value: string) => {
    setSaving(`number:${mode}`);
    setMessage(null);
    try {
      const r = await fetch("/api/nutrition/mode", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, value: Number(value) }),
      });
      const body = await r.json();
      if (!r.ok) {
        setMessage({ tone: "error", text: body.error ?? "The number was refused" });
        return;
      }
      setData(body as ModeResponse);
      setDraft((d) => { const n = { ...d }; delete n[mode]; return n; });
      setMessage({ tone: "ok", text: `Saved the ${label.toLowerCase()} number` });
      onChanged?.();
    } finally {
      setSaving(null);
    }
  }, [onChanged]);

  if (!data) return null;
  const current = data.options?.find((o) => o.current);
  const duration = durationText(data.state);
  const body = bodyText(data.body, data.tier);

  return (
    <Card data-testid="diet-mode-card">
      <CardContent className="py-3 space-y-3">
        <div className="space-y-0.5">
          <div className="text-xs font-medium text-muted-foreground">Diet mode</div>
          <div className="text-sm font-semibold">{current?.label ?? data.state.current}</div>
          {duration && (
            <div className={`text-[11px] ${data.state.overLimitDays ? "text-amber-500" : "text-muted-foreground"}`}>{duration}</div>
          )}
          {body && <div className="text-[11px] text-muted-foreground">{body}</div>}
        </div>

        {data.options === null ? (
          <p className="text-[11px] text-muted-foreground">
            Which modes are open depends on the body-fat estimate in the nutrition profile, and none is set.
          </p>
        ) : (
          <div className="space-y-1.5">
            {data.options.map((o) => (
              <div
                key={o.mode}
                data-testid={`diet-mode-${o.mode}`}
                className={`rounded-md border px-3 py-2 ${o.current ? "border-primary bg-primary/5" : "border-border"}`}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="flex-1 min-w-0 text-left"
                    aria-expanded={open === o.mode}
                    onClick={() => setOpen(open === o.mode ? null : o.mode)}
                  >
                    <span className={`text-sm font-medium ${o.allowed ? "" : "text-muted-foreground"}`}>{o.label}</span>
                    <span className={`block text-[11px] ${o.reasonText ? "text-amber-500" : "text-muted-foreground"}`}>
                      {o.reasonText ?? o.tagline}
                    </span>
                    {o.calories && (
                      <span className="block text-[11px] text-muted-foreground tabular-nums" data-testid={`diet-mode-number-${o.mode}`}>
                        {o.calories.label}: {numberText(o.calories)}
                      </span>
                    )}
                  </button>
                  {o.current ? (
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-primary">current</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!o.allowed || saving !== null}
                      onClick={() => void choose(o.mode, o.label)}
                      data-testid={`diet-mode-choose-${o.mode}`}
                    >
                      {saving === o.mode ? "Switching" : "Choose"}
                    </Button>
                  )}
                </div>
                {open === o.mode && (
                  <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                    <p>{o.description}</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {o.rules.map((rule) => <li key={rule}>{rule}</li>)}
                    </ul>
                    {o.maxDurationDays && <p>At most {o.maxDurationDays} days at a time.</p>}
                    {o.calories && (
                      <form
                        className="flex flex-wrap items-center gap-2 pt-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveNumber(o.mode, o.label, draft[o.mode] ?? String(o.calories!.value));
                        }}
                      >
                        <label htmlFor={`mode-number-${o.mode}`} className="text-foreground">{o.calories.label}</label>
                        <Input
                          id={`mode-number-${o.mode}`}
                          type="number"
                          inputMode="decimal"
                          min={o.calories.min}
                          max={o.calories.max}
                          step={o.calories.unit === "% of TDEE" ? 0.5 : 10}
                          className="h-7 w-24 text-xs tabular-nums"
                          value={draft[o.mode] ?? String(o.calories.value)}
                          onChange={(e) => setDraft((d) => ({ ...d, [o.mode]: e.target.value }))}
                          data-testid={`diet-mode-input-${o.mode}`}
                        />
                        <span>{o.calories.unit}, {o.calories.min} to {o.calories.max}</span>
                        <Button size="sm" variant="outline" type="submit" disabled={saving !== null} data-testid={`diet-mode-save-${o.mode}`}>
                          {saving === `number:${o.mode}` ? "Saving" : "Save"}
                        </Button>
                        <p className="basis-full">{o.calories.explanation}</p>
                      </form>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {data.rails && (
          <div className="space-y-0.5 border-t pt-2" data-testid="safety-rails">
            <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Safety rails</div>
            {railLines(data.rails).map((l) => (
              <div key={l.label} className="grid grid-cols-[6.5rem_1fr] gap-2 text-[11px]">
                <span className="text-muted-foreground">{l.label}</span>
                <span className={l.tone === "warn" ? "text-amber-500" : l.tone === "ok" ? "text-green-500" : "text-muted-foreground"}>{l.text}</span>
              </div>
            ))}
          </div>
        )}

        {message && (
          <p role="status" className={`text-[11px] ${message.tone === "ok" ? "text-green-500" : "text-amber-500"}`}>{message.text}</p>
        )}
      </CardContent>
    </Card>
  );
}
