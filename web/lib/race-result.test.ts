import { describe, it, expect } from "vitest";
import { vdotFromRace } from "banister";
import { acceptRaceResult, distanceLabel } from "./race-result";

const TODAY = "2026-12-05";

describe("acceptRaceResult", () => {
  it("accepts a half marathon with its VDOT", () => {
    const r = acceptRaceResult({ date: "2026-04-12", distance: "half", time: "1:43:27", name: " Spring half " }, TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ raceDate: "2026-04-12", distanceM: 21097.5, timeSeconds: 6207, name: "Spring half" });
    expect(r.value.vdot).toBeCloseTo(vdotFromRace(21097.5, 6207), 10);
  });

  it("takes any other distance in kilometres", () => {
    const r = acceptRaceResult({ date: TODAY, distanceKm: "15", time: "1:05:00" }, TODAY);
    expect(r.ok && r.value.distanceM).toBe(15000);
    const r2 = acceptRaceResult({ date: TODAY, distanceKm: 8.05, time: "33:10" }, TODAY);
    expect(r2.ok && r2.value.distanceM).toBe(8050);
  });

  it("accepts a race on the athlete's own today, and refuses tomorrow", () => {
    expect(acceptRaceResult({ date: TODAY, distance: "5k", time: "22:00" }, TODAY).ok).toBe(true);
    const r = acceptRaceResult({ date: "2026-12-06", distance: "5k", time: "22:00" }, TODAY);
    expect(r).toEqual({ ok: false, error: "The race day is in the future." });
  });

  it("refuses a date that is not a calendar date", () => {
    for (const date of ["", "2026-02-30", "5/12/2026", 20261205, null]) {
      expect(acceptRaceResult({ date, distance: "5k", time: "22:00" }, TODAY).ok).toBe(false);
    }
  });

  it("refuses a missing or out-of-range distance", () => {
    expect(acceptRaceResult({ date: TODAY, time: "22:00" }, TODAY).ok).toBe(false);
    expect(acceptRaceResult({ date: TODAY, distance: "ultra", time: "22:00" }, TODAY).ok).toBe(false);
    expect(acceptRaceResult({ date: TODAY, distanceKm: "1", time: "4:00" }, TODAY).ok).toBe(false);
    expect(acceptRaceResult({ date: TODAY, distanceKm: "abc", time: "22:00" }, TODAY).ok).toBe(false);
  });

  it("refuses a time it cannot read", () => {
    for (const time of ["", "22", "22:60", "fast", 1320]) {
      expect(acceptRaceResult({ date: TODAY, distance: "5k", time }, TODAY).ok).toBe(false);
    }
  });

  it("refuses a time that gives an impossible VDOT, and says which", () => {
    // A marathon time typed for a 10K, and a world-record 5K typed a minute too fast.
    const slow = acceptRaceResult({ date: TODAY, distance: "10k", time: "4:32:10" }, TODAY);
    expect(slow.ok).toBe(false);
    if (!slow.ok) expect(slow.error).toMatch(/VDOT of \d+\.\d, outside 20 to 90/);
    expect(acceptRaceResult({ date: TODAY, distance: "5k", time: "11:35" }, TODAY).ok).toBe(false);
  });

  it("keeps an empty name as none, and cuts a long one", () => {
    const r = acceptRaceResult({ date: TODAY, distance: "5k", time: "22:00", name: "   " }, TODAY);
    expect(r.ok && r.value.name).toBeNull();
    const long = acceptRaceResult({ date: TODAY, distance: "5k", time: "22:00", name: "x".repeat(200) }, TODAY);
    expect(long.ok && long.value.name?.length).toBe(80);
  });
});

describe("distanceLabel", () => {
  it("names the usual distances and gives the rest in kilometres", () => {
    expect(distanceLabel(21097.5)).toBe("Half marathon");
    expect(distanceLabel(5000)).toBe("5K");
    expect(distanceLabel(15000)).toBe("15 km");
    expect(distanceLabel(8050)).toBe("8.05 km");
    expect(distanceLabel(16093.4)).toBe("16.09 km");
    expect(distanceLabel(15000.4)).toBe("15 km");
    expect(distanceLabel(15500)).toBe("15.5 km");
  });
});
