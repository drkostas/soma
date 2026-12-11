import { describe, it, expect } from "vitest";
import { dayMonth, dayMonthYear, days, monthName, perKgText, thousands } from "./card-words";

describe("card-words", () => {
  it("reads a date as a calendar date, whatever the time zone", () => {
    expect(dayMonth("2026-12-11")).toBe("11 Dec");
    expect(dayMonth("2026-01-01")).toBe("1 Jan");
    expect(dayMonthYear("2026-09-04")).toBe("4 Sep 2026");
    expect(monthName(12)).toBe("Dec");
    expect(monthName(13)).toBe("");
  });

  it("groups thousands with commas like the web's English toLocaleString", () => {
    expect(thousands(1500)).toBe("1,500");
    expect(thousands(950)).toBe("950");
    expect(thousands(1234567)).toBe("1,234,567");
    expect(thousands(-2450)).toBe("-2,450");
    expect(thousands(1500.5)).toBe("1,500.5");
  });

  it("writes grams per kg, with the grams only when there is a weight", () => {
    expect(perKgText(1.8, 140)).toBe("1.8 g per kg (140 g)");
    expect(perKgText(2, null)).toBe("2 g per kg");
  });

  it("counts days in words", () => {
    expect(days(1)).toBe("1 day");
    expect(days(0)).toBe("0 days");
    expect(days(14)).toBe("14 days");
  });
});
