import { describe, expect, it } from "vitest";
import { checkRaceResult } from "banister";
import { DISTANCE_CHOICES, distanceFields, fmtRaceDay, localToday, previewLine } from "./race-form";

describe("DISTANCE_CHOICES", () => {
  it("offers the four race distances and Other, with the web form's labels", () => {
    expect(DISTANCE_CHOICES.map((c) => c.key)).toEqual(["5k", "10k", "half", "marathon", "other"]);
    expect(DISTANCE_CHOICES.map((c) => c.label)).toEqual(["5K", "10K", "Half marathon", "Marathon", "Other"]);
  });
});

describe("distanceFields", () => {
  it("sends a preset's key, or the kilometres typed with a comma read as a point", () => {
    expect(distanceFields("half", "")).toEqual({ distance: "half" });
    expect(distanceFields("other", " 8,05 ")).toEqual({ distanceKm: "8.05" });
  });

  it("gives what the server's check accepts", () => {
    const r = checkRaceResult({ date: "2026-04-12", ...distanceFields("other", "8,05"), time: "33:10" }, "2026-12-05");
    expect(r.ok && r.value.distanceM).toBe(8050);
  });
});

describe("previewLine", () => {
  it("asks for the time until it can be read", () => {
    expect(previewLine("half", "", "1:4", null)).toBe("Type the time as 43:27 or 1:43:27.");
    expect(previewLine("other", "", "33:10", null)).toBe("Type the time as 43:27 or 1:43:27.");
  });

  it("gives the VDOT the race implies, and the model's beside it when there is one", () => {
    expect(previewLine("half", "", "1:43:27", null)).toMatch(/^This race means VDOT \d+\.\d\.$/);
    expect(previewLine("half", "", "1:43:27", 47.25)).toMatch(/^This race means VDOT \d+\.\d\. The model's VDOT today is 47\.3\.$/);
  });

  it("warns before saving when no real race gives that VDOT", () => {
    expect(previewLine("10k", "", "4:32:10", 47)).toMatch(/^That would be VDOT \d+\.\d, outside 20 to 90\. Check the distance and the time\.$/);
  });
});

describe("dates", () => {
  it("gives the phone's own calendar date", () => {
    expect(localToday(new Date(2026, 11, 5, 23, 59))).toBe("2026-12-05");
    expect(localToday(new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  });

  it("prints a race day as the same calendar day", () => {
    expect(fmtRaceDay("2026-04-12")).toBe("Apr 12, 2026");
    expect(fmtRaceDay("2026-01-01T00:00:00Z")).toBe("Jan 1, 2026");
  });
});
