/** One invented run of 42 minutes with twelve invented songs, for a visitor who has no music connected. */
import type { PlayedSong } from "./run";
import type { Stand } from "./track";

const SONGS: ReadonlyArray<[name: string, bpm: number, minutes: number]> = [
  ["Slow Morning", 122, 4.2],
  ["Open Window", 134, 3.8],
  ["Copper Wire", 158, 3.1],
  ["Paper Boats", 144, 3.4],
  ["Long Way Up", 162, 3.0],
  ["Static Summer", 148, 3.6],
  ["Nine Lives", 168, 3.2],
  ["Salt and Light", 150, 3.5],
  ["Engine Room", 166, 3.1],
  ["Second Wind", 152, 3.7],
  ["Last Corner", 170, 2.9],
  ["Walk It Home", 120, 4.3],
];
const TOTAL = SONGS.reduce((t, s) => t + s[2], 0);

export const EXAMPLE_MINUTES = Math.round(TOTAL);

export const EXAMPLE: Stand[] = SONGS.map(([name, bpm, minutes], i) => {
  const before = SONGS.slice(0, i).reduce((t, s) => t + s[2], 0);
  return { key: name, from: before / TOTAL, to: (before + minutes) / TOTAL, bpm, state: "full", name: `${name}, ${bpm} beats a minute` };
});
export const exampleSong = (key: string): { name: string; bpm: number } | null => {
  const song = SONGS.find((s) => s[0] === key);
  return song ? { name: song[0], bpm: song[1] } : null;
};

/** The same run while it happens, seen from `now` (in seconds). Six songs are over, the seventh plays and the eighth waits. */
export function exampleSession(now: number) {
  const start = now - (SONGS.slice(0, 6).reduce((t, s) => t + s[2], 0) + 1.6) * 60;
  let t = start;
  const play_history: Array<PlayedSong & { artist: string; image_url: null }> = SONGS.slice(0, 8).map(([name, bpm, minutes], i) => {
    const started_at = t;
    t += minutes * 60;
    return { track_id: `example-${i}`, name, artist: "An invented band", image_url: null, track_bpm: bpm, target_bpm: bpm + [2, -3, 6, 1, -4, 9, 2, -2][i], started_at, duration_ms: minutes * 60_000, status: i < 6 ? "played" : i === 6 ? "current" : "queued" };
  });
  const hr_history = Array.from({ length: Math.floor((now - start) / 30) + 1 }, (_, i) => {
    const ts = start + i * 30;
    const song = [...play_history].reverse().find((s) => s.started_at <= ts) ?? play_history[0];
    return { ts, hr: Math.round(song.track_bpm! + 5 + 3 * Math.sin(i / 3)), target_bpm: song.target_bpm };
  });
  const playing = play_history[6];
  return {
    state: "running" as const,
    hr: 173,
    hr_age_s: 40,
    target_bpm: playing.target_bpm,
    current_track: playing.name,
    queued_track: play_history[7].name,
    ms_remaining: Math.round((playing.started_at + playing.duration_ms! / 1000 - now) * 1000),
    auto_detect: true,
    context_name: "An invented playlist",
    allowed_track_count: 120,
    play_history,
    hr_history,
    queue_history: play_history.slice(1).map((s) => ({ name: s.name, artist: s.artist, target_bpm: s.target_bpm!, track_bpm: s.track_bpm!, reason: "45s_remaining", ts: s.started_at - 45 })),
    ts: now,
  };
}
