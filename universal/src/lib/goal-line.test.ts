import { describe, expect, it } from "vitest";
import { dayTime, goalLineFrom, lastThreeMonths, lineOn } from "./goal-line";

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
  });
  it("draws nothing when the line ended before the first day shown", () => {
    expect(goalLineFrom(line, "2026-04-11")).toEqual([]);
  });
});

describe("lineOn", () => {
  it("fills a day of another series with the value between the neighbours", () => {
    expect(lineOn(["2025-12-31", "2026-01-01", "2026-02-20", "2026-04-11", "2026-04-12"], line, "weight")).toEqual([null, 80, 75, 70, null]);
  });
  it("reads each point on its own day, and nothing from an empty line", () => {
    const pts = [{ date: "2026-01-01", weight: 80 }, { date: "2026-01-02", weight: 79 }, { date: "2026-01-09", weight: 78 }];
    expect(lineOn(pts.map((p) => p.date), pts, "weight")).toEqual([80, 79, 78]);
    expect(lineOn(["2026-01-01"], [] as typeof pts, "weight")).toEqual([null]);
  });
});

describe("lastThreeMonths", () => {
  it("keeps the weigh-ins the website shows", () => {
    const pts = ["2021-01-23", "2026-09-23", "2026-09-25", "2026-12-10"].map((date) => ({ date }));
    expect(lastThreeMonths(pts, new Date("2026-12-24T10:00:00Z")).map((p) => p.date)).toEqual(["2026-09-25", "2026-12-10"]);
  });
  it("gives a week the same width everywhere", () => {
    expect(dayTime("2026-04-01") - dayTime("2026-03-25")).toBe(dayTime("2026-01-08") - dayTime("2026-01-01"));
  });
});
