import { describe, expect, it } from "vitest";
import { dayTime, goalLineFrom, timeDay, timeTicks } from "./goal-line";

const line = [
  { date: "2026-01-01", weight: 80, bf: 20 },
  { date: "2026-04-11", weight: 70, bf: 10 },
];

describe("goalLineFrom", () => {
  it("starts a line that began earlier at the first day shown, with that day's value", () => {
    expect(goalLineFrom(line, "2026-02-20")).toEqual([{ date: "2026-02-20", weight: 75, bf: 15 }, line[1]]);
  });
  it("keeps a line that begins on or after the first day shown", () => {
    expect(goalLineFrom(line, "2026-01-01")).toEqual(line);
    expect(goalLineFrom(line, "2025-12-31")).toEqual(line);
  });
  it("draws nothing when the line ended before the first day shown", () => {
    expect(goalLineFrom(line, "2026-04-11")).toEqual([]);
    expect(goalLineFrom(line, "2026-05-01")).toEqual([]);
  });
  it("keeps the line when there is no other day to start from, and an empty line", () => {
    expect(goalLineFrom(line, null)).toEqual(line);
    expect(goalLineFrom([], "2026-05-01")).toEqual([]);
  });
});

describe("the time axis", () => {
  it("gives a week the same width everywhere, also across a clock change", () => {
    const week = dayTime("2026-01-08") - dayTime("2026-01-01");
    expect(dayTime("2026-04-01") - dayTime("2026-03-25")).toBe(week);
    expect(timeDay(dayTime("2026-03-29"))).toBe("2026-03-29");
  });
  it("spreads whole days evenly and never repeats one", () => {
    expect(timeTicks(dayTime("2026-01-01"), dayTime("2026-01-31"), 7).map(timeDay)).toEqual([
      "2026-01-01", "2026-01-06", "2026-01-11", "2026-01-16", "2026-01-21", "2026-01-26", "2026-01-31",
    ]);
    expect(timeTicks(dayTime("2026-01-01"), dayTime("2026-01-03"), 7).map(timeDay)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
    expect(timeTicks(dayTime("2026-01-01"), dayTime("2026-01-01"), 7)).toHaveLength(1);
  });
});
