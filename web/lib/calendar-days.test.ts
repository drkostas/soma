import { describe, expect, it } from "vitest";
import { calendarDays, dayBack } from "./calendar-days";

describe("calendarDays", () => {
  it("lists every date from the first to the last, both included", () => {
    expect(calendarDays("2026-02-27", "2026-03-02")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it("is one day when both ends are the same, and empty when the end is first", () => {
    expect(calendarDays("2026-12-11", "2026-12-11")).toEqual(["2026-12-11"]);
    expect(calendarDays("2026-12-11", "2026-12-10")).toEqual([]);
  });
});

describe("dayBack", () => {
  it("counts back and forward across a month and a year end", () => {
    expect(dayBack("2026-03-01", 1)).toBe("2026-02-28");
    expect(dayBack("2026-02-28", -1)).toBe("2026-03-01");
    expect(dayBack("2026-12-11", 6)).toBe("2026-12-05");
    expect(dayBack("2027-01-01", 1)).toBe("2026-12-31");
  });
});
