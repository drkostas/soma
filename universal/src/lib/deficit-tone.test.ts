import { describe, it, expect } from "vitest";
import { deficitColor } from "macro-engine-core";
import { DEFICIT_MUTED, DEFICIT_SHADE, deficitTone } from "./deficit-tone";

const GREEN = "#6ad4a0";
const AMBER = "#e0a458";
const RED = "#e06060";

// The plan route's deficit is ate minus burn, so a day in deficit is negative.
describe("deficitTone (#1339)", () => {
  it("a deficit that reached the goal is green", () => {
    expect(deficitTone(-500, 400)).toBe(GREEN);
    expect(deficitTone(-400, 400)).toBe(GREEN);
  });

  it("a deficit short of the goal is amber, however small", () => {
    expect(deficitTone(-150, 400)).toBe(AMBER);
    expect(deficitTone(-1, 400)).toBe(AMBER);
  });

  it("a surplus is red, however small", () => {
    expect(deficitTone(250, 400)).toBe(RED);
    expect(deficitTone(1, 400)).toBe(RED);
  });

  it("a day exactly level is muted", () => {
    expect(deficitTone(0, 400)).toBe(DEFICIT_MUTED);
  });

  it("without a deficit goal no day is judged, as in the web's trend table", () => {
    expect(deficitTone(250, 0)).toBe(DEFICIT_MUTED);
    expect(deficitTone(-250, 0)).toBe(DEFICIT_MUTED);
  });

  it("is the package's verdict for the deficit reached, in the app's shade", () => {
    const days: Array<[number, number]> = [
      [-900, 400], [-400, 400], [-399, 400], [-1, 400], [0, 400], [1, 400], [600, 400], [300, 0], [-300, 0],
    ];
    for (const [deficit, goal] of days) {
      const verdict = deficitColor(-deficit, goal);
      expect(deficitTone(deficit, goal)).toBe(DEFICIT_SHADE[verdict] ?? DEFICIT_MUTED);
    }
    // Every verdict the days above produce has a shade or is the muted one, so none falls through unseen.
    expect(Object.keys(DEFICIT_SHADE).sort()).toEqual(["text-danger", "text-success", "text-warning"]);
  });
});
