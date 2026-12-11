"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Body fat (#1291), from /api/nutrition/body-fat. Where the day's body fat comes from (a
 * measurement moved to the day's weight by Forbes's rule, or the profile's estimate), and a form
 * to add a measurement from a tape measure, a DEXA scan, calipers or a clinic's scan. A scale's own
 * body-fat readings are never used.
 */

type Method = "navy" | "dexa" | "caliper" | "bia";

interface Composition {
  weightKg: number;
  weighedOn: string;
  bodyFatPct: number | null;
  bodyFatSource: "measured" | "profile" | null;
  ffmKg: number | null;
  measurement: { measuredOn: string; method: string; bodyFatPct: number; usedBodyFatPct: number; weightKg: number; weeksSince: number; fatSigmaKg: number } | null;
}

interface Water {
  creatine: { doseG: number; startDate: string | null; waterKg: number } | null;
  carbs: {
    yesterdayCarbsG: number;
    usualCarbsG: number;
    usualDays: number;
    carbDeltaG: number;
    glycogenKg: number;
    refeedOn: string | null;
    refeedKg: number;
    lowKg: number;
    highKg: number;
  } | null;
}

interface Measurement {
  id: number;
  measuredOn: string;
  method: string;
  bodyFatPct: number;
  weightKg: number;
  notes: string | null;
}

const METHOD_NAME: Record<string, string> = {
  navy: "Tape measure",
  dexa: "DEXA scan",
  caliper: "Skinfold calipers",
  bia: "Clinic scan (bioimpedance)",
  nhanes: "Formula estimate",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
}

async function call<T>(path: string, init?: RequestInit): Promise<{ data: T | null; error: string | null }> {
  const r = await fetch(path, { cache: "no-store", ...init });
  if (r.ok) return { data: (await r.json()) as T, error: null };
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  return { data: null, error: j.error ?? `Could not reach body fat (${r.status})` };
}

function Source({ c }: { c: Composition }) {
  if (c.bodyFatPct === null) return <p className="text-[11px] text-muted-foreground">No body fat yet. Add a measurement, or set an estimate in the profile.</p>;
  if (c.bodyFatSource === "profile") {
    return (
      <p className="text-[11px] text-muted-foreground" data-testid="body-fat-source">
        {c.bodyFatPct}% is the profile&apos;s estimate, held at every weight. A measurement replaces it, and from then on the body fat follows the weight.
      </p>
    );
  }
  const m = c.measurement!;
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="body-fat-source">
      {m.usedBodyFatPct !== m.bodyFatPct &&
        `A clinic scan counts the water creatine holds in the muscles as lean mass, so its ${m.bodyFatPct}% is taken as ${m.usedBodyFatPct}%. `}
      Measured {m.usedBodyFatPct}% by {METHOD_NAME[m.method] ?? m.method} on {shortDate(m.measuredOn)} at {m.weightKg} kg. At {c.weightKg} kg, Forbes&apos;s rule splits the
      change into fat and fat-free mass, so the body fat is now {c.bodyFatPct}%. The fat mass is known to about {m.fatSigmaKg} kg
      {m.weeksSince > 12 ? `, wider because the measurement is ${Math.round(m.weeksSince)} weeks old` : ""}.
    </p>
  );
}

function WaterLines({ w, weightKg }: { w: Water; weightKg: number }) {
  const lines: string[] = [];
  if (w.creatine && w.creatine.waterKg > 0) {
    lines.push(
      `About ${w.creatine.waterKg.toFixed(1)} kg of the ${weightKg} kg is water that creatine (${w.creatine.doseG} g a day) holds in the muscles. It is lean mass, not fat.`,
    );
  }
  const c = w.carbs;
  if (c) {
    const dir = c.carbDeltaG >= 0 ? "more" : "less";
    let line = `Yesterday you ate ${c.yesterdayCarbsG} g of carbohydrate, ${Math.abs(c.carbDeltaG)} g ${dir} than your usual ${c.usualCarbsG} g. The body stores water with it, so the scale reads about ${Math.abs(c.glycogenKg).toFixed(1)} kg ${c.glycogenKg >= 0 ? "higher" : "lower"} than it otherwise would`;
    if (c.refeedOn && c.refeedKg >= 0.05) line += `, and the refeed on ${shortDate(c.refeedOn)} adds about ${c.refeedKg.toFixed(1)} kg`;
    lines.push(`${line}. Water this size can move the scale either way, so read this weigh-in as ${c.lowKg} to ${c.highKg} kg.`);
  }
  if (!lines.length) return null;
  return (
    <div className="space-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground" data-testid="body-fat-water">
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </div>
  );
}

export function BodyFatCard({ today }: { today: string }) {
  const [c, setC] = useState<Composition | null>(null);
  const [list, setList] = useState<Measurement[]>([]);
  const [water, setWater] = useState<Water | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [method, setMethod] = useState<Method>("navy");
  const [form, setForm] = useState({ measured_on: today, body_fat_pct: "", neck_cm: "", waist_cm: "", hip_cm: "", weight_kg: "", notes: "" });

  const load = useCallback(async () => {
    const r = await call<{ composition: Composition | null; measurements: Measurement[]; water: Water | null }>("/api/nutrition/body-fat");
    if (r.data) {
      setC(r.data.composition);
      setList(r.data.measurements);
      setWater(r.data.water);
    }
    if (r.error) setError(r.error);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; every setState it causes runs after the response.
    void load();
  }, [load]);

  const save = async () => {
    const body: Record<string, unknown> = { measured_on: form.measured_on, method, notes: form.notes || null, weight_kg: form.weight_kg || null };
    if (method === "navy") Object.assign(body, { neck_cm: form.neck_cm, waist_cm: form.waist_cm, hip_cm: form.hip_cm || null });
    else body.body_fat_pct = form.body_fat_pct;
    const r = await call<{ id: number }>("/api/nutrition/body-fat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.error) return setError(r.error);
    setError(null);
    setAdding(false);
    await load();
  };

  const remove = async (id: number) => {
    const r = await call(`/api/nutrition/body-fat?id=${id}`, { method: "DELETE" });
    if (r.error) return setError(r.error);
    await load();
  };

  if (!c && !error) return null;
  const field = (key: keyof typeof form, label: string, placeholder: string, type = "number") => (
    <label className="flex items-center justify-between gap-3 text-[11px]">
      <span className="text-muted-foreground">{label}</span>
      <input
        type={type}
        value={form[key]}
        max={type === "date" ? today : undefined}
        placeholder={placeholder}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        data-testid={`body-fat-${key}`}
        className="w-32 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-right text-foreground"
      />
    </label>
  );
  return (
    <Card data-testid="body-fat-card">
      <CardContent className="space-y-2 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-xs font-medium text-muted-foreground">Body fat and water</div>
          {c?.bodyFatPct != null && (
            <div className="text-[11px] tabular-nums" data-testid="body-fat-now">
              {c.bodyFatPct}%{c.ffmKg !== null ? `, fat-free mass ${c.ffmKg} kg` : ""}
            </div>
          )}
        </div>
        {error && <p className="text-[11px] text-amber-500">{error}</p>}
        {c && <Source c={c} />}
        {c && water && <WaterLines w={water} weightKg={c.weightKg} />}
        {list.length > 0 && (
          <ul className="space-y-0.5 text-[11px]" data-testid="body-fat-list">
            {list.map((m) => (
              <li key={m.id} className="flex items-baseline justify-between gap-3">
                <span>
                  <span className="text-muted-foreground tabular-nums">{shortDate(m.measuredOn)}</span> {m.bodyFatPct}% by {METHOD_NAME[m.method] ?? m.method} at {m.weightKg} kg
                </span>
                <button type="button" onClick={() => void remove(m.id)} className="text-muted-foreground hover:text-foreground">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {adding ? (
          <div className="space-y-1.5 border-t border-border pt-2" data-testid="body-fat-form">
            <label className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-muted-foreground">How</span>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
                data-testid="body-fat-method"
                className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground"
              >
                {(["navy", "dexa", "caliper", "bia"] as Method[]).map((m) => (
                  <option key={m} value={m}>
                    {METHOD_NAME[m]}
                  </option>
                ))}
              </select>
            </label>
            {field("measured_on", "When", "", "date")}
            {method === "navy" ? (
              <>
                {field("neck_cm", "Neck, cm", "38")}
                {field("waist_cm", "Waist at the navel, cm", "86")}
                {field("hip_cm", "Hips, cm (women only)", "")}
                <p className="text-[10px] text-muted-foreground">The body fat is worked out from these and the height and sex in the profile (the US Navy formula).</p>
              </>
            ) : (
              field("body_fat_pct", "Body fat, %", "21.5")
            )}
            {field("weight_kg", "Weight, kg (optional)", "the weigh-in that day")}
            {field("notes", "Note", "", "text")}
            <div className="flex gap-1.5">
              <button type="button" onClick={() => void save()} data-testid="body-fat-save" className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted">
                Save the measurement
              </button>
              <button type="button" onClick={() => setAdding(false)} className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} data-testid="body-fat-add" className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted">
            Add a measurement
          </button>
        )}
      </CardContent>
    </Card>
  );
}
