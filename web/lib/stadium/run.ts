/**
 * From a planned or a running session to the stands on the track, and the few words beside them.
 */
import { segsForGenerate, type Segment, type SegmentItem } from "run-dj/segments";
import { HR_STALE_SECONDS } from "@/lib/hr-freshness";
import type { Stand } from "./track";

/** The parts of a song that the picture needs. */
export interface PlannedSong {
  track_id: string;
  name: string;
  tempo: number;
  duration_ms: number;
  is_skip?: boolean;
  is_half_time?: boolean;
}

export interface PlannedStand<S extends PlannedSong> extends Stand {
  /** Which parts of the run it belongs to, as positions in the flat list, and the one range they share. */
  parts: number[];
  segment: Segment;
  song: S | null;
}

/** With a slow song the feet land twice on every beat, so it runs like one of double its tempo. */
export const feels = (song: Pick<PlannedSong, "tempo" | "is_half_time">): number => Math.round(song.is_half_time ? song.tempo * 2 : song.tempo);

/** Is the song slower than the part wants, and right when the feet land twice on every beat? */
export const atHalfTempo = (tempo: number, part: Pick<Segment, "bpm_min" | "bpm_max" | "bpm_tolerance">): boolean => {
  const slowest = part.bpm_min - part.bpm_tolerance;
  return tempo > 0 && tempo < slowest && tempo * 2 >= slowest && tempo * 2 <= part.bpm_max + part.bpm_tolerance;
};

const TYPICAL_MS = 210_000;
/** The last song of a part starts about a minute before the part ends, and is skipped when the next part begins. */
const SKIP_S = 60;

/**
 * Every song of a plan as a stand, in the order in which they are heard.
 *
 * The parts are those that songs are chosen for, so a repeat group stands as its kinds of steps and
 * not as every step. A part without songs is an outline at its own tempo. When the songs of a part
 * are longer than the part, they share its length, so that no song is missing from the picture.
 */
export function plannedStands<S extends PlannedSong>(
  items: SegmentItem[],
  songsAt: Readonly<Record<number, { songs: S[]; loading?: boolean } | undefined>>,
  left: ReadonlySet<string>,
): PlannedStand<S>[] {
  let n = 0;
  const { segments, flatIndexMap } = segsForGenerate(items, () => `part-${n++}`);
  const total = segments.reduce((t, s) => t + Math.max(0, s.duration_s || 0), 0);
  if (!(total > 0)) return [];

  const out: PlannedStand<S>[] = [];
  let start = 0;
  segments.forEach((segment, k) => {
    const long = Math.max(0, segment.duration_s || 0);
    const parts = flatIndexMap[k];
    const here = songsAt[parts[0]];
    const songs = here?.loading ? [] : (here?.songs ?? []).filter((s) => !left.has(s.track_id));
    const end = start + long;
    if (long > 0 && !songs.length) {
      const bpm = Math.round((segment.bpm_min + segment.bpm_max) / 2) || null;
      out.push({ key: `part-${k}`, from: start / total, to: end / total, bpm, state: "open", name: `${partWord(segment.type)}, no song yet`, waiting: here?.loading, parts, segment, song: null });
    } else if (long > 0) {
      const seconds = (s: S) => (s.duration_ms > 0 ? s.duration_ms : TYPICAL_MS) / 1000;
      const whole = songs.filter((s) => !s.is_skip);
      const skips = songs.filter((s) => s.is_skip);
      const want = whole.reduce((t, s) => t + seconds(s), 0);
      const kept = skips.length ? Math.min(SKIP_S, long / 2) : 0;
      const room = skips.length && !whole.length ? 0 : long - kept;
      const squeeze = want > room ? room / want : 1;
      let t = start;
      const add = (song: S, length: number) => {
        const bpm = song.tempo > 0 ? feels({ tempo: song.tempo, is_half_time: song.is_half_time || atHalfTempo(song.tempo, segment) }) : null;
        out.push({ key: `${k}:${song.track_id}`, from: t / total, to: Math.min(end, t + length) / total, bpm, state: "full", name: bpm ? `${song.name}, ${bpm} beats a minute` : song.name, parts, segment, song });
        t += length;
      };
      whole.forEach((s) => add(s, seconds(s) * squeeze));
      const rest = (end - t) / (skips.length || 1);
      skips.forEach((s) => add(s, Math.min(rest, seconds(s))));
    }
    start = end;
  });
  return out;
}

const PART_WORDS: Record<string, string> = { warmup: "Warm-up", easy: "Easy", aerobic: "Aerobic", tempo: "Tempo", interval: "Interval", vo2max: "VO2 max", recovery: "Recovery", rest: "Rest", strides: "Strides", cooldown: "Cool-down" };
export const partWord = (type: string): string => PART_WORDS[type] ?? type;

/** How the run begins and ends, when one of the two is clearly slower than the middle. */
export function shapeWords(stands: ReadonlyArray<Pick<Stand, "bpm">>): string | null {
  const all = stands.map((s) => s.bpm).filter((b): b is number => !!b);
  if (all.length < 3) return null;
  const middle = [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
  const [first, last] = [all[0] <= middle - 8, all[all.length - 1] <= middle - 8];
  return first && last ? "It begins slowly and ends slowly" : first ? "It begins slowly" : last ? "It ends slowly" : null;
}

export interface PlayedSong {
  track_id: string;
  name: string;
  track_bpm: number | null;
  target_bpm: number | null;
  started_at: number;
  duration_ms: number | null;
  status: "played" | "current" | "queued";
}

/** Nobody knows how long a run with live music becomes, so a lap is the shortest of these that holds it. */
const LAPS_MIN = [30, 45, 60, 90, 120, 180, 240];
/** The player keeps the last twenty songs and two hours of heart readings. */
const KEPT_SONGS = 20;
const KEPT_S = 7_200;

/** The tempo that the feet follow. A song at half or double the wanted tempo was chosen for that one. */
export function heardAs(track: number | null, wanted: number | null): number | null {
  if (!track) return null;
  if (!wanted) return Math.round(track);
  return Math.round([track, track * 2, track / 2].reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a)));
}

/** When a song ended. A song that was skipped ends where the next one begins. */
export function endOf(songs: ReadonlyArray<PlayedSong>, i: number): number {
  const s = songs[i];
  const own = s.started_at + (s.duration_ms ? s.duration_ms : TYPICAL_MS) / 1000;
  const next = songs[i + 1];
  return next && next.status !== "queued" ? Math.max(s.started_at, Math.min(own, next.started_at)) : own;
}

/** The songs of a running session on a lap, with its length in minutes. */
export function liveStands(songs: ReadonlyArray<PlayedSong>): { stands: Stand[]; minutes: number } {
  if (!songs.length) return { stands: [], minutes: LAPS_MIN[0] };
  const start = songs[0].started_at;
  const end = Math.max(...songs.map((_, i) => endOf(songs, i)));
  const need = (end - start) / 60;
  const minutes = LAPS_MIN.find((m) => m >= need) ?? Math.ceil(need / 60) * 60;
  let done = 0;
  const stands = songs.map((s, i): Stand => {
    const from = Math.max(done, (s.started_at - start) / 60 / minutes);
    const to = Math.max(from, (endOf(songs, i) - start) / 60 / minutes);
    done = to;
    const bpm = heardAs(s.track_bpm, s.target_bpm);
    return { key: `${s.track_id}:${i}`, from, to, bpm, state: s.status === "current" ? "mark" : s.status === "queued" ? "open" : "full", name: `${s.name}${bpm ? `, ${bpm} beats a minute` : ""}` };
  });
  return { stands, minutes };
}

/** Minutes since the music began. After the oldest reading is gone it is only known that there were more. */
export function minutesSoFar(songs: ReadonlyArray<PlayedSong>, hearts: ReadonlyArray<{ ts: number }>, now: number): { minutes: number; more: boolean } | null {
  const starts = [...songs.filter((s) => s.status !== "queued").map((s) => s.started_at), ...hearts.map((h) => h.ts)];
  if (!starts.length) return null;
  const long = Math.max(0, now - Math.min(...starts));
  return { minutes: Math.floor(long / 60), more: songs.length >= KEPT_SONGS && long >= KEPT_S - 60 };
}

/** What the page says about the heart. An old reading is named as an old one. */
export function heartWords(hr: number | null | undefined, ageS: number | null | undefined): string {
  if (!hr) return "No heart reading yet";
  if (ageS == null || ageS <= HR_STALE_SECONDS) return `Your heart is at ${hr}`;
  const [n, unit] = ageS < 3600 ? [Math.round(ageS / 60), "minute"] : [Math.round(ageS / 3600), "hour"];
  return `Your heart was at ${hr}, ${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

/** What the page says about the tempo of a song. */
export function tempoWords(tempo: number | null | undefined, felt: number | null | undefined): string | null {
  if (!tempo) return null;
  const own = Math.round(tempo);
  return felt && Math.abs(felt - own) > 1 ? `${own} beats a minute, it feels like ${felt}` : `${own} beats a minute`;
}
