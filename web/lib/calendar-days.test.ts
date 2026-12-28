import { describe, expect, it } from "vitest";
import { calendarDays, calendarWeeks, dayBack, monthName } from "./calendar-days";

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

describe("calendarWeeks", () => {
  it("ends with today and begins every week on Monday", () => {
    const weeks = calendarWeeks("2026-12-30", 3);
    expect(weeks.map((week) => week[0])).toEqual(["2026-12-14", "2026-12-21", "2026-12-28"]);
    expect(weeks.at(-1)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
  });

  it("puts a Monday first in its own week and a Sunday last in the week before", () => {
    expect(calendarWeeks("2026-12-28", 1)).toEqual([["2026-12-28"]]);
    expect(calendarWeeks("2026-12-27", 1)[0]).toHaveLength(7);
  });

  it("shows whole weeks further back, also across the change of the clocks", () => {
    const weeks = calendarWeeks("2026-04-15", 4, 2);
    expect(weeks.map((week) => week.length)).toEqual([7, 7, 7, 7]);
    expect([weeks[0][0], weeks[3][6]]).toEqual(["2026-03-09", "2026-04-05"]);
  });
});

describe("monthName", () => {
  it("is the month of the written day in every zone", () => expect(monthName("2026-07-01")).toBe("Jul"));
});
