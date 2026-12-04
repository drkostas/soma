import { describe, it, expect } from "vitest";
import { DEFAULT_GRACE_MINUTES } from "hevy2garmin";
import type { QueryFn } from "./db";
import { evenWatchSamples, getWatchSettings, waitsForWatch, WATCH_SAMPLE_SECONDS } from "./gym-watch";

/** A query function that answers every statement with `rows`. */
function answering(rows: unknown[]): QueryFn {
  return (async () => rows) as unknown as QueryFn;
}

describe("getWatchSettings: the Hevy-to-Garmin rule's watch settings (#1270)", () => {
  it("defaults to merge and the engine's wait when the rule says nothing", async () => {
    expect(await getWatchSettings(answering([{ garmin: { enabled: true } }]))).toEqual({
      strategy: "merge",
      graceMinutes: DEFAULT_GRACE_MINUTES,
    });
  });

  it("defaults the same way when there is no such rule", async () => {
    expect(await getWatchSettings(answering([]))).toEqual({ strategy: "merge", graceMinutes: DEFAULT_GRACE_MINUTES });
  });

  it("reads the strategy and the wait the rule holds", async () => {
    const sql = answering([{ garmin: { enabled: true, watch_strategy: "replace", grace_minutes: 30 } }]);
    expect(await getWatchSettings(sql)).toEqual({ strategy: "replace", graceMinutes: 30 });
  });

  it("ignores values the engine does not know", async () => {
    const sql = answering([{ garmin: { watch_strategy: "delete-everything", grace_minutes: "soon" } }]);
    expect(await getWatchSettings(sql)).toEqual({ strategy: "merge", graceMinutes: DEFAULT_GRACE_MINUTES });
  });
});

describe("waitsForWatch: the grace period before a new workout is uploaded (#1268)", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  it("waits while the workout ended less than the grace period ago", () => {
    expect(waitsForWatch({ end_time: "2026-12-04T11:00:00Z" }, 120, now)).toBe(true);
  });
  it("goes ahead once it has passed", () => {
    expect(waitsForWatch({ end_time: "2026-12-04T09:00:00Z" }, 120, now)).toBe(false);
  });
  it("never waits with a grace period of 0", () => {
    expect(waitsForWatch({ end_time: "2026-12-04T11:59:00Z" }, 0, now)).toBe(false);
  });
});

describe("evenWatchSamples: the watch's readings on an even grid (#1271)", () => {
  it("averages the readings inside each slot", () => {
    const out = evenWatchSamples([{ time: 1, hr: 100 }, { time: 4, hr: 110 }, { time: 12, hr: 120 }], 20);
    expect(WATCH_SAMPLE_SECONDS).toBe(10);
    expect(out).toEqual([105, 120]);
  });

  it("repeats the last value through a gap, and starts with the first reading", () => {
    const out = evenWatchSamples([{ time: 25, hr: 130 }, { time: 55, hr: 140 }], 60);
    expect(out).toEqual([130, 130, 130, 130, 130, 140]);
  });

  it("is empty without readings", () => {
    expect(evenWatchSamples([], 600)).toEqual([]);
    expect(evenWatchSamples([{ time: 5, hr: 0 }], 600)).toEqual([]);
  });

  it("puts a reading past the end into the last slot", () => {
    expect(evenWatchSamples([{ time: 5, hr: 100 }, { time: 31, hr: 140 }], 30)).toEqual([100, 100, 140]);
  });
});
