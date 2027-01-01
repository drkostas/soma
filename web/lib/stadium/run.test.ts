import { describe, expect, it } from "vitest";
import { makeSegment, parsedToItems } from "run-dj/segments";
import { asPair } from "./pair";
import { EXAMPLE, EXAMPLE_MINUTES, exampleSession, exampleSong } from "./example";
import { endOf, heardAs, heartWords, liveStands, minutesSoFar, plannedStands, shapeWords, tempoWords, type PlannedSong, type PlayedSong } from "./run";
import { bare } from "./track";

let id = 0;
const ids = () => `i${id++}`;
const song = (track_id: string, over: Partial<PlannedSong> = {}): PlannedSong => ({ track_id, name: `Song ${track_id}`, tempo: 150, duration_ms: 200_000, ...over });
const none = new Set<string>();
const lengths = (stands: ReadonlyArray<{ from: number; to: number }>) => stands.map((s) => Math.round((s.to - s.from) * 1000) / 1000);

describe("a planned run", () => {
  it("without parts has no stands", () => {
    expect(plannedStands([], {}, none)).toEqual([]);
    expect(plannedStands([makeSegment({ duration_s: 0 }, ids)], {}, none)).toEqual([]);
  });
  it("without songs shows its parts as outlines at their own tempo", () => {
    const items = parsedToItems([{ type: "warmup", duration_s: 600 }, { type: "tempo", duration_s: 1200 }, { type: "cooldown", duration_s: 600 }], ids);
    const stands = plannedStands(items, {}, none);
    expect(stands.map((s) => [s.state, s.bpm])).toEqual([["open", 120], ["open", 170], ["open", 75]]);
    expect(lengths(stands)).toEqual([0.25, 0.5, 0.25]);
  });
  it("while songs are chosen for a part, the part waits", () => {
    const [stand] = plannedStands([makeSegment({ duration_s: 600 }, ids)], { 0: { songs: [song("a")], loading: true } }, none);
    expect([stand.state, stand.waiting, stand.song]).toEqual(["open", true, null]);
  });
  it("with one song leaves the rest of the lap empty", () => {
    const stands = plannedStands([makeSegment({ duration_s: 800 }, ids)], { 0: { songs: [song("a")] } }, none);
    expect(lengths(stands)).toEqual([0.25]);
    expect(bare(stands)).toEqual([{ from: 0.25, to: 1 }]);
  });
  it("loses no song when the songs are longer than their part", () => {
    const songs = ["a", "b", "c", "d", "e"].map((t) => song(t));
    const stands = plannedStands([makeSegment({ duration_s: 300 }, ids)], { 0: { songs } }, none);
    expect(stands.map((s) => s.song?.track_id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(stands.at(-1)!.to).toBeCloseTo(1);
    expect(new Set(lengths(stands))).toEqual(new Set([0.2]));
  });
  it("gives the song to skip the last minute, and ends the part with it", () => {
    const stands = plannedStands([makeSegment({ duration_s: 460 }, ids)], { 0: { songs: [song("skip", { is_skip: true }), song("a"), song("b")] } }, none);
    expect(stands.map((s) => s.song?.track_id)).toEqual(["a", "b", "skip"]);
    expect((stands[2].to - stands[2].from) * 460).toBeCloseTo(60);
  });
  it("leaves out a song that the user took out", () => {
    const stands = plannedStands([makeSegment({ duration_s: 400 }, ids)], { 0: { songs: [song("a"), song("b")] } }, new Set(["a"]));
    expect(stands.map((s) => s.song?.track_id)).toEqual(["b"]);
  });
  it("counts a slow song as the steps that it is run with", () => {
    const [stand] = plannedStands([makeSegment({ duration_s: 400 }, ids)], { 0: { songs: [song("a", { tempo: 82, is_half_time: true })] } }, none);
    expect(stand.bpm).toBe(164);
  });
  it("knows a slow song also when nobody marked it as one", () => {
    const tempoPart = makeSegment({ type: "tempo", duration_s: 400 }, ids);
    expect([80, 158, 150, 60].map((tempo) => plannedStands([tempoPart], { 0: { songs: [song("a", { tempo })] } }, none)[0].bpm)).toEqual([160, 158, 150, 60]);
  });
  it("with long repeats has one stretch for each kind of step, and every position of it", () => {
    const items = parsedToItems([{ type: "warmup", duration_s: 600 }, { type: "repeat", repeat_count: 3, children: [{ type: "interval", duration_s: 240 }, { type: "recovery", duration_s: 180 }] }], ids);
    const stands = plannedStands(items, {}, none);
    expect(stands.map((s) => [s.segment.type, s.parts, s.segment.duration_s])).toEqual([["warmup", [0], 600], ["interval", [1, 3, 5], 720], ["recovery", [2, 4, 6], 540]]);
    expect(stands.at(-1)!.to).toBeCloseTo(1);
  });
  it("gives every stand a key of its own, also when one song stands in two parts", () => {
    const items = parsedToItems([{ type: "easy", duration_s: 300 }, { type: "easy", duration_s: 300 }], ids);
    const stands = plannedStands(items, { 0: { songs: [song("a")] }, 1: { songs: [song("a")] } }, none);
    expect(new Set(stands.map((s) => s.key)).size).toBe(2);
  });
  it("a song without a length or a tempo is still a stand", () => {
    const [stand] = plannedStands([makeSegment({ duration_s: 420 }, ids)], { 0: { songs: [song("a", { duration_ms: 0, tempo: 0 })] } }, none);
    expect([stand.bpm, lengths([stand])[0], stand.name]).toEqual([null, 0.5, "Song a"]);
  });
});

describe("the words about the shape of a run", () => {
  const of = (...bpm: Array<number | null>) => shapeWords(bpm.map((b) => ({ bpm: b })));
  it("say which end is slow", () => {
    expect([of(120, 160, 160, 118), of(120, 160, 162), of(160, 162, 120), of(160, 162, 158)]).toEqual(["It begins slowly and ends slowly", "It begins slowly", "It ends slowly", null]);
  });
  it("say nothing about one or two songs, or songs without a tempo", () => expect([of(), of(120), of(120, 160), of(null, null, null)]).toEqual([null, null, null, null]));
});

describe("a running session", () => {
  const played = (i: number, over: Partial<PlayedSong> = {}): PlayedSong => ({ track_id: `t${i}`, name: `Song ${i}`, track_bpm: 150, target_bpm: 150, started_at: 1000 + i * 200, duration_ms: 200_000, status: "played", ...over });

  it("without songs is an empty half hour", () => expect(liveStands([])).toEqual({ stands: [], minutes: 30 }));
  it("marks the song that plays and draws the next one as an outline", () => {
    const { stands, minutes } = liveStands([played(0), played(1, { status: "current" }), played(2, { status: "queued" })]);
    expect(stands.map((s) => s.state)).toEqual(["full", "mark", "open"]);
    expect(minutes).toBe(30);
    expect(stands[2].to).toBeCloseTo(600 / 1800);
  });
  it("gets a longer lap when the run becomes longer", () => {
    const songs = Array.from({ length: 20 }, (_, i) => played(i));
    expect(liveStands(songs).minutes).toBe(90);
    expect(liveStands(songs.map((s, i) => ({ ...s, started_at: 1000 + i * 1000, duration_ms: 1_000_000 }))).minutes).toBe(360);
    expect(Math.max(...liveStands(songs).stands.map((s) => s.to))).toBeLessThanOrEqual(1);
  });
  it("ends a skipped song where the next one began", () => {
    const songs = [played(0), played(1, { started_at: 1050, status: "current" })];
    expect(endOf(songs, 0)).toBe(1050);
    const { stands } = liveStands(songs);
    expect(stands[0].to).toBeCloseTo(stands[1].from);
  });
  it("draws a song at the tempo it was chosen for", () => expect([heardAs(75, 152), heardAs(150, 148), heardAs(184, 92), heardAs(140, null), heardAs(null, 150)]).toEqual([150, 150, 92, 140, null]));
  it("knows how long the music plays, and says when it can only know a part", () => {
    expect(minutesSoFar([], [], 5000)).toBeNull();
    expect(minutesSoFar([played(0)], [], 1000 + 23 * 60 + 5)).toEqual({ minutes: 23, more: false });
    expect(minutesSoFar([played(0, { status: "queued" })], [], 5000)).toBeNull();
    expect(minutesSoFar(Array.from({ length: 20 }, (_, i) => played(i)), [{ ts: 800 }], 800 + 7200)).toEqual({ minutes: 120, more: true });
  });
});

describe("the words about the heart and the tempo", () => {
  it("name an old reading as an old one", () => {
    expect([heartWords(173, 40), heartWords(173, null), heartWords(173, 720), heartWords(173, 3600), heartWords(173, 8000)]).toEqual(["Your heart is at 173", "Your heart is at 173", "Your heart was at 173, 12 minutes ago", "Your heart was at 173, 1 hour ago", "Your heart was at 173, 2 hours ago"]);
  });
  it("say so when there is no heart rate", () => expect([heartWords(null, null), heartWords(undefined, 10), heartWords(0, 10)]).toEqual(Array(3).fill("No heart reading yet")));
  it("say what a slow song feels like", () => expect([tempoWords(168, 168), tempoWords(75.4, 151), tempoWords(null, null)]).toEqual(["168 beats a minute", "75 beats a minute, it feels like 151", null]));
});

describe("the example", () => {
  it("is a full lap of twelve songs in 42 minutes", () => {
    expect([EXAMPLE.length, EXAMPLE_MINUTES, bare(EXAMPLE)]).toEqual([12, 42, []]);
    expect(exampleSong("Copper Wire")).toEqual({ name: "Copper Wire", bpm: 158 });
    expect(exampleSong("x")).toBeNull();
  });
  it("while it happens plays the seventh song", () => {
    const now = 1_700_000_000;
    const live = exampleSession(now);
    expect([live.current_track, live.queued_track]).toEqual(["Nine Lives", "Salt and Light"]);
    expect(liveStands(live.play_history).stands.map((s) => s.state)).toEqual([...Array(6).fill("full"), "mark", "open"]);
    expect(minutesSoFar(live.play_history, live.hr_history, now)?.minutes).toBe(22);
    expect(live.ms_remaining).toBe(96_000);
  });
});

it("a colour choice that nobody offers is the first pair", () => expect([asPair("red"), asPair("violet"), asPair("blue"), asPair(null)]).toEqual(["red", "violet", "violet", "violet"]));
