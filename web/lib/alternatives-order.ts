/**
 * The order of the song alternatives shown under a segment in the playlist builder (#1287).
 *
 * The strip used to fetch and shuffle the pool again every time a song was placed or skipped, so
 * the songs on screen changed places under the cursor. Now the pool is shuffled once for each
 * segment setting, from a seed, and a placed or skipped song only drops out of that order. A new
 * setting (BPM, energy, mood or genres) gets a new seed, so the alternatives still change when the
 * segment does.
 *
 * The order is derived from the pool and the seed through run-dj's seeded generator (mulberry32),
 * so the same pool and seed always give the same order. The tests pin it that way.
 */
import { interleavedShuffle, mulberry32 } from "run-dj/dj-shuffle";

interface Track {
  track_id: string;
}

/**
 * The pool in artist-spread order for this seed. The pool is sorted by track id first, so the order
 * depends only on which songs are in it and on the seed, never on the order the query returned them
 * in (the query orders by tempo, and ties come back in any order).
 */
export function alternativesOrder<T extends Track>(pool: readonly T[], seed: number): T[] {
  const sorted = [...pool].sort((a, b) => (a.track_id < b.track_id ? -1 : a.track_id > b.track_id ? 1 : 0));
  return interleavedShuffle(sorted, null, mulberry32(seed)) as T[];
}

/** The order without the songs already placed in the playlist or skipped, the rest in place. */
export function availableAlternatives<T extends Track>(
  order: readonly T[],
  placedIds: ReadonlySet<string>,
  excludedIds: ReadonlySet<string>,
): T[] {
  return order.filter((s) => !placedIds.has(s.track_id) && !excludedIds.has(s.track_id));
}

/** A fresh seed for a new segment setting. */
export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 32);
}

/** What the songs of a part have to be, for the list of alternatives and for "Other song". */
export interface PartRange {
  bpm_min: number;
  bpm_max: number;
  bpm_tolerance: number;
  valence_min: number;
  valence_max: number;
  min_energy: number;
  genres: string[];
}

export function alternativesQuery(part: PartRange, without: readonly string[]): URLSearchParams {
  return new URLSearchParams({
    bpm_min: part.bpm_min.toString(),
    bpm_max: part.bpm_max.toString(),
    bpm_tol: part.bpm_tolerance.toString(),
    energy_min: (part.min_energy - 0.2).toString(),
    valence_min: part.valence_min.toString(),
    valence_max: part.valence_max.toString(),
    half_time: "true",
    exclude: without.join(","),
    ...(part.genres.length > 0 ? { genres: part.genres.join(",") } : {}),
  });
}
