/**
 * The what-if slider on the training page's computation graph: the predicted HM pace it shows
 * comes from the athlete's own pace, never from the fixed default (#1274).
 */
import { describe, it, expect } from "vitest";
import { applyPaceFactors } from "banister";
import { recomputeGraphForSlider, DEFAULT_BASE_PACE, type ComputationGraph, type GraphNode } from "./training-engine";

const node = (id: string, value: number | null): GraphNode => ({
  id,
  column: "merge",
  label: id,
  value,
  unit: "",
  color: "",
  tooltip: { short: id },
});

/** An athlete whose base HM pace is 260 s/km, with readiness 0.98, fatigue 1.01 and weight 1.02. */
const BASE = 260;
const RF = 0.98, FF = 1.01, WF = 1.02;
function graph(): ComputationGraph {
  return {
    nodes: [
      node("readiness_factor", RF),
      node("fatigue_factor", FF),
      node("weight_factor", WF),
      node("slider_factor", 1),
      node("adjusted_pace", Math.round(BASE * RF * FF * WF)),
    ],
    edges: [],
    overrides: [],
  };
}
const pace = (g: ComputationGraph) => g.nodes.find((n) => n.id === "adjusted_pace")!.value!;

describe("recomputeGraphForSlider", () => {
  it("keeps the page's predicted pace when the slider is at 1", () => {
    expect(pace(recomputeGraphForSlider(graph(), 1))).toBeCloseTo(pace(graph()), 0);
  });

  it("⛔ scales the athlete's own pace, not the 284 s/km default", () => {
    const moved = pace(recomputeGraphForSlider(graph(), 1.5));
    // The graph keeps the page's pace in whole seconds, so the recovered base is within a second.
    expect(Math.abs(moved - applyPaceFactors(BASE, RF * FF * WF, 1.5))).toBeLessThan(1);
    expect(Math.abs(moved - applyPaceFactors(DEFAULT_BASE_PACE, RF * FF * WF, 1.5))).toBeGreaterThan(20);
  });

  it("shows a rest day as no pace", () => {
    const g = graph();
    g.nodes.find((n) => n.id === "readiness_factor")!.value = -1;
    expect(recomputeGraphForSlider(g, 1.2).nodes.find((n) => n.id === "adjusted_pace")!.value).toBeNull();
  });
});
