import { describe, it, expect } from "vitest";
import { dayLabel, metres, monthDay, monthDayUnlessThisYear, monthDayYear, monthYear } from "./short-date";

// Noon, so the date is the same calendar day in every time zone the tests run in.
const sep17 = new Date(2026, 8, 17, 12);

describe("short dates", () => {
  it("prints the same text in every runtime, with a straight apostrophe before the year", () => {
    expect(monthDayYear(sep17)).toBe("Sep 17, '26");
    expect(monthYear(sep17)).toBe("Sep '26");
    expect(monthDay(sep17)).toBe("Sep 17");
  });

  it("leaves the year out in the current year and keeps it in another", () => {
    expect(monthDayUnlessThisYear(sep17, new Date(2026, 11, 10, 12))).toBe("Sep 17");
    expect(monthDayUnlessThisYear(sep17, new Date(2027, 0, 2, 12))).toBe("Sep 17, '26");
  });

  it("never prints the runtime's curly apostrophe", () => {
    for (const s of [monthDayYear(sep17), monthYear(sep17)]) expect(s).not.toContain("’");
  });
});

describe("dayLabel", () => {
  it("counts calendar days and not spans of 24 hours", () => {
    const morning = new Date(2026, 8, 17, 8);
    expect(dayLabel(new Date(2026, 8, 17, 18), morning)).toBe("Today");
    expect(dayLabel(new Date(2026, 8, 17, 1), morning)).toBe("Today");
    expect(dayLabel(new Date(2026, 8, 16, 21), morning)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 8, 15, 21), morning)).toBe("2d ago");
  });

  it("gives the date from a week on", () => {
    expect(dayLabel(new Date(2026, 8, 11, 23), sep17)).toBe("6d ago");
    expect(dayLabel(new Date(2026, 8, 10, 1), sep17)).toBe("Sep 10");
  });
});

describe("metres", () => {
  it("rounds to whole metres with a fixed thousands separator", () => {
    expect(metres(56.308)).toBe("56m");
    expect(metres(1234.6)).toBe("1,235m");
    expect(metres(0.4)).toBe("0m");
  });
});

describe("a date in the first drawing, which is in UTC", () => {
  it("keeps the day of a time that has no zone, as Garmin writes it", () => {
    for (const time of ["2026-09-17 00:30:00", "2026-09-17T23:30:00.0"]) expect(monthDay(time, "UTC")).toBe("Sep 17");
  });

  it("moves a time that has a zone to UTC", () => {
    expect(monthDay("2026-09-17T23:30:00-05:00", "UTC")).toBe("Sep 18");
    expect(monthDay("2026-09-17T23:30:00Z", "UTC")).toBe("Sep 17");
  });
});
