"use client";

import { useEffect, useState } from "react";
import type { Reminder } from "macro-engine-core";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const URL = "/api/nutrition/reminders";

/** When to be reminded to weigh in, log a meal or close the day (#1376). The phone app sends them; the times are set here or there. */
export function ReminderSettings() {
  const [list, setList] = useState<Reminder[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(URL, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { reminders: Reminder[] };
        if (alive) setList(j.reminders);
      })
      .catch((e: Error) => alive && setError(`Could not read the reminders (${e.message}).`));
    return () => { alive = false; };
  }, []);

  const change = async (id: string, to: { time?: string; enabled?: boolean }) => {
    setError(null);
    const r = await fetch(URL, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: [{ id, ...to }] }),
    }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { reminders?: Reminder[]; error?: string } | null;
    if (r?.ok && j?.reminders) setList(j.reminders);
    else setError(j?.error ?? "Could not save it.");
  };

  return (
    <Card data-testid="reminder-settings">
      <CardContent className="space-y-4 pt-4">
        <div>
          <h2 className="text-sm font-medium">Reminders</h2>
          <p className="text-xs text-muted-foreground">The phone app sends these as notifications. A meal that is already logged or skipped is not asked about.</p>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
        </div>
        {list?.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3">
            <label className="flex min-w-0 items-center gap-2 text-sm">
              <input type="checkbox" checked={r.enabled} onChange={(e) => void change(r.id, { enabled: e.target.checked })} data-testid={`reminder-${r.id}`} className="size-4 accent-primary" />
              {r.label}
            </label>
            <Input
              type="time"
              defaultValue={r.time}
              aria-label={`${r.label} time`}
              data-testid={`reminder-${r.id}-time`}
              onBlur={(e) => { if (e.target.value && e.target.value !== r.time) void change(r.id, { time: e.target.value }); }}
              className={`h-9 w-32 tabular-nums ${r.enabled ? "" : "text-muted-foreground"}`}
            />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
