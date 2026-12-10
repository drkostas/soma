/**
 * The race result form on the Training tab (#1323), as plain functions: the distance choices, what
 * the form sends for each, and the sentence under the form. The rule itself is banister's
 * (checkRaceResult on the server, raceVdotPreview here), so the app, the web form and the server
 * agree on every VDOT and every bound.
 */
import { RACE_DISTANCES, RACE_VDOT_MAX, RACE_VDOT_MIN, raceVdotPreview } from "banister";

/** The key of the distance typed in kilometres. */
export const OTHER = "other";

/** A distance choice: the key the server reads and the label on its pill. */
export interface DistanceChoice {
  key: string;
  label: string;
}

/**
 * RACE_DISTANCES and then Other, with the web form's labels. The pills wrap to a second row on a
 * narrow phone, so no label is cut or split.
 */
export const DISTANCE_CHOICES: readonly DistanceChoice[] = [
  ...RACE_DISTANCES.map((d) => ({ key: d.key, label: d.label })),
  { key: OTHER, label: "Other" },
];

/** What the form sends for its distance: the key of a preset, or the kilometres as typed. */
export function distanceFields(choiceKey: string, km: string): { distance: string } | { distanceKm: string } {
  return choiceKey === OTHER ? { distanceKm: km.trim().replace(",", ".") } : { distance: choiceKey };
}

/**
 * The sentence under the form: how to type the time while it cannot be read, the VDOT the race
 * implies once it can, and a warning when no real race gives that VDOT. The words are the web
 * form's.
 */
export function previewLine(choiceKey: string, km: string, time: string, currentVdot: number | null | undefined): string {
  const preview = raceVdotPreview({ ...distanceFields(choiceKey, km), time });
  if (preview == null) return "Type the time as 43:27 or 1:43:27.";
  const v = preview.vdot.toFixed(1);
  if (!preview.plausible) return `That would be VDOT ${v}, outside ${RACE_VDOT_MIN} to ${RACE_VDOT_MAX}. Check the distance and the time.`;
  return currentVdot ? `This race means VDOT ${v}. The model's VDOT today is ${currentVdot.toFixed(1)}.` : `This race means VDOT ${v}.`;
}

/** The phone's calendar date, YYYY-MM-DD. The server checks the race day against the same day. */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** A race day for the list, such as "Apr 12, 2026", read as a calendar date so no zone moves it. */
export function fmtRaceDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
