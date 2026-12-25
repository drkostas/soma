import { describe, expect, it } from "vitest";
import { estimateNote } from "./estimate-note";

const day = (date: string, source: "observed" | "partial" | "extrapolated" | "estimated") => ({ date, source });

describe("estimateNote", () => {
  it("says nothing when every day was logged", () => {
    expect(estimateNote([day("2026-03-01", "observed"), day("2026-03-02", "observed")], "2026-02-20")).toBeNull();
    expect(estimateNote([], "2026-02-20")).toBeNull();
  });

  it("says how many of the days are estimates", () => {
    const days = [day("2026-03-01", "observed"), day("2026-03-02", "partial"), day("2026-03-03", "extrapolated"), day("2026-03-04", "estimated")];
    expect(estimateNote(days, "2026-03-04")).toBe("3 of the 4 days are estimates, because not all food was logged.");
    expect(estimateNote(days.slice(0, 2), "2026-03-04")).toBe("1 of the 2 days is an estimate, because not all food was logged.");
    expect(estimateNote(days.slice(1), "2026-03-04")).toBe("All 3 days are estimates, because not all food was logged.");
    expect(estimateNote([day("2026-03-03", "extrapolated")], "2026-03-04")).toBe("This day is an estimate, because not all food was logged.");
  });

  it("names the last weigh-in when an estimate comes after it", () => {
    expect(estimateNote([day("2026-03-10", "extrapolated"), day("2026-03-11", "extrapolated")], "2026-03-10")).toBe(
      "All 2 days are estimates, because not all food was logged. The last weigh-in is from 10 March, and a new one makes the average better.",
    );
  });

  it("does not name it when only logged days come after it", () => {
    expect(estimateNote([day("2026-03-09", "extrapolated"), day("2026-03-11", "observed")], "2026-03-10")).not.toContain("weigh-in");
    expect(estimateNote([day("2026-03-09", "extrapolated")], null)).not.toContain("weigh-in");
  });
});
