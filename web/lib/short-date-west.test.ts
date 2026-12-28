import { describe, it, expect, vi } from "vitest";

// Before the imports, because the formats of short-date.ts take the zone when the file is loaded.
vi.hoisted(() => {
  process.env.TZ = "America/Los_Angeles";
});
import { dayLabel, localDate, monthDay, monthDayYear, monthYear } from "./short-date";

describe("a day for a visitor west of Greenwich", () => {
  it("runs in a zone where the plain reading of a day gives the day before", () => {
    expect(new Date("2026-09-01").getDate()).toBe(31);
  });

  it("stays the same day", () => {
    expect(monthDay("2026-09-01")).toBe("Sep 1");
    expect(monthDayYear("2027-01-01")).toBe("Jan 1, '27");
    expect(monthYear("2026-09-01")).toBe("Sep '26");
    expect(localDate("2026-09-01").toLocaleDateString("en-US", { weekday: "short", day: "numeric" })).toBe("1 Tue");
    expect(dayLabel("2026-09-01", new Date(2026, 8, 1, 9))).toBe("Today");
  });

  it("leaves a moment and the time of a watch as they are", () => {
    expect(localDate("2026-09-01T03:00:00Z").getTime()).toBe(Date.UTC(2026, 8, 1, 3));
    expect(monthDay("2026-09-01 00:30:00")).toBe("Sep 1");
    expect(localDate(5000).getTime()).toBe(5000);
  });
});
