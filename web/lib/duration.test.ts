import { describe, it, expect } from "vitest";
import { clockOrDurationStr, stepDurationStr } from "./duration";

describe("stepDurationStr", () => {
  it("prints seconds, minutes, or compact hours as the step editor always has", () => {
    expect(stepDurationStr(0.5)).toBe("30s");
    expect(stepDurationStr(45)).toBe("45min");
    expect(stepDurationStr(65)).toBe("1h5m");
    expect(stepDurationStr(120)).toBe("2h");
  });
  it("never prints 60 of a unit (#1306)", () => {
    // The old editor printed "1h60m", "60min" and "60s" for these.
    expect(stepDurationStr(119.7)).toBe("2h");
    expect(stepDurationStr(59.7)).toBe("1h");
    expect(stepDurationStr(0.995)).toBe("1min");
  });
});

describe("clockOrDurationStr", () => {
  it("is a clock under an hour and hours and minutes from the hour", () => {
    expect(clockOrDurationStr(1500)).toBe("25:00");
    expect(clockOrDurationStr(5398)).toBe("1h 29m");
  });
  it("never prints :60 (#1306)", () => {
    // A run of 2399.83 s was shown as "39:60" in the activity modal.
    expect(clockOrDurationStr(2399.83)).toBe("40:00");
    expect(clockOrDurationStr(3599.6)).toBe("1h 0m");
  });
});
