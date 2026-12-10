"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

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
}

interface ModeResponse {
  state: { current: string; since: string | null; daysInMode: number | null; maxDurationDays: number | null; overLimitDays: number | null };
  tier: string | null;
  body: { bodyFatPct: number | null; bodyFatSource: "profile" | null; weightKg: number; ffmKg: number | null } | null;
  options: ModeOption[] | null;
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
  return `Body fat ${b.bodyFatPct}% (the profile's estimate) at ${b.weightKg} kg${b.ffmKg ? `, fat-free mass ${b.ffmKg} kg` : ""}${tier ? `, tier ${tier}` : ""}`;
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
                  </div>
                )}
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
