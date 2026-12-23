/**
 * The water and sodium card's words (#1344), the app's side of web/components/hydration-card.tsx.
 * Both read /api/nutrition/hydration. The effective water (what was drunk, less 10 mL per gram of
 * alcohol and half a mL per mg of caffeine past 500), the water target (28 mL per kg) and the sodium
 * target (1,500 mg at rest plus 950 mg per litre of sweat) are worked out on the server, so this
 * file only turns the answer into sentences. Food's sodium is not tracked, so no sodium intake is
 * ever shown, only what was added to drinks.
 */
import { thousands } from "./card-words";

export type DrinkKind = "water" | "coffee" | "tea";

export interface WaterEntry {
  id: number;
  loggedAt: string;
  kind: DrinkKind;
  volumeMl: number;
  caffeineMg: number;
  sodiumMg: number;
}

export interface HydrationDay {
  date: string;
  entries: WaterEntry[];
  alcohol: { name: string; volumeMl: number; ethanolG: number }[];
  totals: { volumeMl: number; ethanolG: number; caffeineMg: number; effectiveMl: number };
  addedSodiumMg: number;
  sweatMl: number | null;
  weightKg: number | null;
  water: { beverageMl: number; totalMl: number } | null;
  sodiumTargetMg: number;
  /** Missing from a server older than #1343. */
  lowSodium?: { hours: number; waterMlPerHour: number; sodiumMgPerHour: number } | null;
}

/** The one-press drinks, as on the web card. */
export const QUICK_DRINKS: { kind: DrinkKind; ml: number; label: string }[] = [
  { kind: "water", ml: 250, label: "Glass of water" },
  { kind: "water", ml: 500, label: "Bottle of water" },
  { kind: "coffee", ml: 250, label: "Coffee" },
  { kind: "tea", ml: 250, label: "Tea" },
];

export const KIND_NAME: Record<DrinkKind, string> = { water: "Water", coffee: "Coffee", tea: "Tea" };

export const NO_TARGET_TEXT = "No weigh-in yet, so there is no water target (it is 28 mL per kg).";

/** "250 mL", or "1.5 L" from a litre up. */
export function ml(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(2).replace(/0$/, "")} L` : `${v} mL`;
}

/** How full the bar is, 0 to 100, against the water to drink. */
export function waterPct(day: HydrationDay): number {
  const target = day.water?.beverageMl ?? null;
  return target ? Math.min(100, Math.round((day.totals.effectiveMl / target) * 100)) : 0;
}

/** Why the water target is what it is, or null without a weigh-in. */
export function targetWhyText(day: HydrationDay): string | null {
  if (!day.water || day.weightKg === null) return null;
  return `${ml(day.water.beverageMl)} to drink is 28 mL per kg at ${day.weightKg} kg. Food brings it to about ${ml(day.water.totalMl)} in all.`;
}

/** What alcohol and caffeine took off the water drunk, or null when nothing did. */
export function lessText(day: HydrationDay): string | null {
  const less = day.totals.volumeMl - day.totals.effectiveMl;
  if (less <= 0) return null;
  const why = [
    day.totals.ethanolG > 0 ? `${day.totals.ethanolG} g of alcohol` : null,
    day.totals.caffeineMg > 500 ? `caffeine past 500 mg (${day.totals.caffeineMg} mg)` : null,
  ]
    .filter(Boolean)
    .join(" and ");
  return `${ml(day.totals.volumeMl)} drunk, ${ml(less)} less for ${why}.`;
}

/** "Coffee 250 mL, 95 mg caffeine, 200 mg sodium". */
export function entryText(e: WaterEntry): string {
  return `${KIND_NAME[e.kind]} ${ml(e.volumeMl)}${e.caffeineMg > 0 ? `, ${e.caffeineMg} mg caffeine` : ""}${e.sodiumMg > 0 ? `, ${e.sodiumMg} mg sodium` : ""}`;
}

/** "08:15" in the phone's own clock. */
export function entryTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** A drink from the drinks log, counted for its alcohol. */
export function alcoholText(a: HydrationDay["alcohol"][number]): string {
  return `${a.name} ${ml(a.volumeMl)} from the drinks log, ${a.ethanolG} g alcohol`;
}

/** "2,450 mg". */
export function sodiumTargetText(day: HydrationDay): string {
  return `${thousands(day.sodiumTargetMg)} mg`;
}

/** Where the sodium target comes from, and that only sodium added to drinks is counted. */
export function sodiumNote(day: HydrationDay): string {
  const base =
    day.sweatMl === null
      ? "1,500 mg at rest. Garmin has no sweat figure for this day yet."
      : day.sweatMl === 0
        ? "1,500 mg at rest, with no sweat from an activity on this day."
        : `1,500 mg at rest plus 950 mg per litre of the ${ml(day.sweatMl)} Garmin estimates your activities sweated.`;
  const added = day.addedSodiumMg > 0 ? ` (${thousands(day.addedSodiumMg)} mg so far)` : "";
  return `${base} Food's sodium is not tracked, so only sodium added to drinks is counted${added}.`;
}

/** The warning for a long activity with a lot of water and little sodium, or null. */
export function lowSodiumText(day: HydrationDay): string | null {
  const r = day.lowSodium;
  if (!r) return null;
  return `You logged ${ml(r.waterMlPerHour)} and ${r.sodiumMgPerHour} mg of sodium an hour during ${r.hours} hours of activity. That much water with little salt can make the sodium in the blood too low. Drink less an hour or add salt. Sodium from food is not counted here.`;
}

/** The sodium typed for the next drink, as the server takes it, or the reason it cannot be sent. */
export function parseSodium(raw: string): { ok: true; mg: number } | { ok: false; error: string } {
  const t = raw.trim();
  if (t === "") return { ok: true, mg: 0 };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0) return { ok: false, error: "The sodium must be a whole number of mg" };
  return { ok: true, mg: n };
}
