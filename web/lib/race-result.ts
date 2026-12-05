/**
 * A race result typed into the training page, and the rules for accepting one (#1285).
 *
 * ⛔ A PURE MODULE ON PURPOSE. Every race result becomes an anchor of the Banister fit, which sets
 * the VDOT behind every pace, prediction and projection in soma. A slipped digit ("4:32:10" typed
 * for a 10K) would pull all of them, so the bounds live here where they are tested, and the route
 * only stores what this accepts.
 */
import { RACE_DISTANCES, parseTimeStr, vdotFromRace } from "banister";

/** What the form sends. */
export interface IncomingRaceResult {
  /** The race day, YYYY-MM-DD. */
  date?: unknown;
  /** One of RACE_DISTANCES' keys ("5k", "10k", "half", "marathon"), or absent with `distanceKm`. */
  distance?: unknown;
  /** Any other distance, in kilometres. */
  distanceKm?: unknown;
  /** The finishing time as typed, "M:SS" or "H:MM:SS". */
  time?: unknown;
  /** An optional name, such as the race's. */
  name?: unknown;
}

export interface AcceptedRaceResult {
  raceDate: string;
  distanceM: number;
  timeSeconds: number;
  name: string | null;
  vdot: number;
}

/** The lowest and highest VDOT a real race gives. Daniels' tables run from 30 to 85. */
export const VDOT_MIN = 20;
export const VDOT_MAX = 90;

/** The shortest and longest race distance accepted, in metres (the same bounds as the table's CHECK). */
export const DISTANCE_MIN_M = 1500;
export const DISTANCE_MAX_M = 100_000;

const NAME_MAX = 80;

function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Accept a race result, or say what is wrong with it in words the form can show. `today` is the
 * athlete's calendar date, so a race can be entered on its own evening and never in the future.
 */
export function acceptRaceResult(
  input: IncomingRaceResult,
  today: string,
): { ok: true; value: AcceptedRaceResult } | { ok: false; error: string } {
  const date = typeof input.date === "string" ? input.date.trim() : "";
  if (!isCalendarDate(date)) return { ok: false, error: "Give the race day as a date." };
  if (date > today) return { ok: false, error: "The race day is in the future." };
  if (date < "2000-01-01") return { ok: false, error: "The race day is before 2000." };

  let distanceM: number;
  const preset = RACE_DISTANCES.find((d) => d.key === input.distance);
  if (preset) {
    distanceM = preset.meters;
  } else {
    const km = typeof input.distanceKm === "number" ? input.distanceKm : Number(input.distanceKm);
    if (input.distanceKm == null || input.distanceKm === "" || !Number.isFinite(km)) {
      return { ok: false, error: "Choose a distance, or give it in kilometres." };
    }
    distanceM = Math.round(km * 1000 * 10) / 10;
  }
  if (distanceM < DISTANCE_MIN_M || distanceM > DISTANCE_MAX_M) {
    return { ok: false, error: `The distance must be between ${DISTANCE_MIN_M / 1000} and ${DISTANCE_MAX_M / 1000} km.` };
  }

  const timeSeconds = typeof input.time === "string" ? parseTimeStr(input.time) : null;
  if (timeSeconds == null || timeSeconds <= 0) {
    return { ok: false, error: "Give the time as minutes and seconds (43:27) or hours, minutes and seconds (1:43:27)." };
  }

  const vdot = vdotFromRace(distanceM, timeSeconds);
  if (!Number.isFinite(vdot) || vdot < VDOT_MIN || vdot > VDOT_MAX) {
    const shown = Number.isFinite(vdot) ? vdot.toFixed(1) : "no number";
    return {
      ok: false,
      error: `That time at that distance gives a VDOT of ${shown}, outside ${VDOT_MIN} to ${VDOT_MAX}. Check the distance and the time.`,
    };
  }

  const rawName = typeof input.name === "string" ? input.name.trim() : "";
  const name = rawName ? rawName.slice(0, NAME_MAX) : null;

  return { ok: true, value: { raceDate: date, distanceM, timeSeconds, name, vdot } };
}

/** The label of a distance: the preset's when it is one of RACE_DISTANCES, otherwise kilometres. */
export function distanceLabel(distanceM: number): string {
  const preset = RACE_DISTANCES.find((d) => Math.abs(d.meters - distanceM) < 0.5);
  if (preset) return preset.label;
  const km = distanceM / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(2).replace(/\.?0+$/, "")} km`;
}
