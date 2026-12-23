"use client";

import { useEffect, useState } from "react";
import { PROFILE_SETTINGS, type ProfileSetting, type ProfileValue } from "macro-engine-core";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ProfileValues, SomaSetting } from "@/lib/nutrition-profile";

const GROUPS: { title: string; keys: SomaSetting[] }[] = [
  { title: "Goal", keys: ["target_bf_pct", "target_date"] },
  { title: "Calories", keys: ["daily_deficit", "tdee_estimate"] },
  { title: "Body", keys: ["estimated_bf_pct", "height_cm", "sex"] },
];

/** The nutrition profile's settings (#1375), each saved on its own through /api/nutrition/profile. */
export function NutritionSettings() {
  const [values, setValues] = useState<ProfileValues | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/nutrition/profile", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { values: ProfileValues | null };
        if (!alive) return;
        if (j.values) setValues(j.values);
        else setError("There is no nutrition profile yet. The Day tab sets one up.");
      })
      .catch((e: Error) => alive && setError(`Could not read the settings (${e.message}).`));
    return () => { alive = false; };
  }, []);

  /** Saves one setting. Null when it was stored, otherwise what is wrong with it. */
  const save = async (key: SomaSetting, value: ProfileValue): Promise<string | null> => {
    const r = await fetch("/api/nutrition/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: value }),
    }).catch(() => null);
    if (!r) return "Could not reach the server.";
    const j = (await r.json().catch(() => ({}))) as { values?: ProfileValues; errors?: Record<string, string> };
    if (!r.ok || !j.values) return j.errors?.[key] ?? j.errors?._ ?? `Could not save it (${r.status}).`;
    setValues(j.values);
    return null;
  };

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!values) return <p className="text-sm text-muted-foreground">Loading the settings...</p>;
  return (
    <div className="space-y-4" data-testid="nutrition-settings">
      {GROUPS.map((g) => (
        <Card key={g.title}>
          <CardContent className="space-y-4 pt-4">
            <h2 className="text-sm font-medium">{g.title}</h2>
            {g.keys.map((k) => (
              <SettingRow key={`${k}-${values[k] ?? ""}`} name={k} spec={PROFILE_SETTINGS[k]} value={values[k]} onSave={(v) => save(k, v)} />
            ))}
          </CardContent>
        </Card>
      ))}
      <p className="text-xs text-muted-foreground">
        Weight follows your weigh-ins, the step goal and BMR come from Garmin, and protein, carbs and fat follow your body fat and the day&apos;s training, so they are not set here.
      </p>
    </div>
  );
}

function SettingRow({ name, spec, value, onSave }: {
  name: SomaSetting;
  spec: ProfileSetting;
  value: ProfileValue;
  onSave: (v: ProfileValue) => Promise<string | null>;
}) {
  const stored = value === null ? "" : String(value);
  const [draft, setDraft] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `setting-${name}`;

  const save = async (next: string) => {
    setBusy(true);
    setError(await onSave(next.trim() === "" ? null : next.trim()));
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 sm:flex-1">
        <label htmlFor={id} className="text-sm">{spec.label}</label>
        <p id={`${id}-help`} className="text-xs text-muted-foreground">{spec.help}</p>
        {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
      </div>
      {spec.kind === "choice" ? (
        <select
          id={id}
          data-testid={id}
          aria-describedby={`${id}-help`}
          value={draft}
          disabled={busy}
          onChange={(e) => { setDraft(e.target.value); void save(e.target.value); }}
          className="h-9 rounded-md border bg-transparent px-2 text-sm sm:w-56"
        >
          {stored === "" && <option value="">Not set</option>}
          {spec.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      ) : (
        <form className="flex items-center gap-2 sm:w-56" onSubmit={(e) => { e.preventDefault(); void save(draft); }}>
          <Input
            id={id}
            data-testid={id}
            aria-describedby={`${id}-help`}
            type={spec.kind === "date" ? "date" : "text"}
            inputMode={spec.kind === "number" ? "decimal" : undefined}
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(null); }}
            className="h-9 min-w-0 flex-1 tabular-nums"
          />
          {spec.kind === "number" && <span className="w-9 text-xs text-muted-foreground">{spec.unit}</span>}
          {draft !== stored && <Button type="submit" size="sm" disabled={busy} data-testid={`${id}-save`}>{busy ? "Saving..." : "Save"}</Button>}
        </form>
      )}
    </div>
  );
}
