/**
 * The race-taper card's words (#1344), the app's side of web/components/taper-card.tsx. Both read
 * /api/nutrition/taper, which answers only in the two weeks before the current plan's race and the
 * week after it. The numbers are guidance and the day's targets stay as they are.
 */
import { dayMonth, perKgText } from "./card-words";

export type TaperPhase = "volume_taper" | "intensity_taper" | "glycogen_loading" | "race_day" | "recovery";

export interface Taper {
  raceDate: string;
  daysToRace: number;
  phase: TaperPhase;
  carbGPerKg: number;
  proteinGPerKg: number;
  carbG: number | null;
  proteinG: number | null;
  weightKg: number | null;
}

export const TAPER_PHASE: Record<TaperPhase, { name: string; what: string }> = {
  volume_taper: { name: "Taper", what: "Training volume comes down over the two weeks before the race." },
  intensity_taper: { name: "Final week", what: "Keep some race pace, with less volume, and eat more carbs." },
  glycogen_loading: { name: "Carb loading", what: "The last 3 days fill the muscles' glycogen for race day." },
  race_day: { name: "Race day", what: "Carbs before and during the race." },
  recovery: { name: "Recovery week", what: "Refill glycogen and repair muscle after the race." },
};

/** "Race on 20 Dec, in 9 days", "Race today, 20 Dec" or "Race was on 20 Dec, 2 days before this day". */
export function whenText(t: Taper): string {
  const d = dayMonth(t.raceDate);
  if (t.daysToRace === 0) return `Race today, ${d}`;
  if (t.daysToRace > 0) return `Race on ${d}, in ${t.daysToRace} day${t.daysToRace === 1 ? "" : "s"}`;
  const after = -t.daysToRace;
  return `Race was on ${d}, ${after} day${after === 1 ? "" : "s"} before this day`;
}

export function carbText(t: Taper): string {
  return perKgText(t.carbGPerKg, t.carbG);
}

export function proteinText(t: Taper): string {
  return perKgText(t.proteinGPerKg, t.proteinG);
}

/** That this is guidance only, and why there are no grams without a weigh-in. */
export function taperNote(t: Taper): string {
  return `Guidance only. The day's targets stay as they are.${t.weightKg === null ? " With no weigh-in, the grams are not worked out." : ""}`;
}
