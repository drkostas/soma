"use client";

import type { GraphNode } from "@/lib/training-engine";
import { DEFAULT_BASE_PACE } from "@/lib/training-engine";
import { PaceWaterfall } from "@/components/pace-waterfall";
import { ResponseCurve } from "@/components/response-curve";
import { DEFAULT_CALIBRATION_WEIGHT_KG, basePaceFromAdjusted, readinessFactorCalc, fatigueFactorCalc } from "banister";

/** Just above z = -2, where readiness turns into a rest day and the factor stops being a pace. */
const REST_EDGE_Z = -1.999;

/**
 * A factor curve at its anchors, carried out to the athlete's own value when that lies beyond them,
 * so the marker sits on the line. Nothing is added below `lowest`, where the curve stops being a pace.
 */
function curveThrough(f: (x: number) => number, anchors: number[], x: number, lowest = -Infinity): { x: number; y: number }[] {
  const outside = x >= lowest && (x < anchors[0] || x > anchors[anchors.length - 1]);
  return (outside ? [...anchors, x] : anchors).sort((a, b) => a - b).map((v) => ({ x: v, y: f(v) }));
}

export interface GraphTooltipProps {
  node: GraphNode;
  depth: "quick" | "deep";
  x: number;
  y: number;
  /** All graph nodes, keyed by id. Needed for decomposition views. */
  allNodes?: Map<string, GraphNode>;
}

/** Green for faster (negative seconds), red for slower (positive). */
const FASTER_COLOR = "oklch(62% 0.17 142)";
const SLOWER_COLOR = "oklch(60% 0.22 25)";
const NEUTRAL_COLOR = "oklch(0.7 0.05 250)";

function waterfallColor(seconds: number): string {
  if (Math.abs(seconds) < 0.05) return NEUTRAL_COLOR;
  return seconds < 0 ? FASTER_COLOR : SLOWER_COLOR;
}

export function GraphTooltip({ node, depth, x, y, allNodes }: GraphTooltipProps) {
  // Build waterfall data for adjusted_pace deep tooltip
  const showWaterfall =
    depth === "deep" &&
    node.id === "adjusted_pace" &&
    node.value != null &&
    allNodes;

  let waterfallEl: React.ReactNode = null;
  if (showWaterfall) {
    const ap = allNodes.get("adjusted_pace")?.value;
    const rf = allNodes.get("readiness_factor")?.value ?? 1.0;
    const ff = allNodes.get("fatigue_factor")?.value ?? 1.0;
    const wf = allNodes.get("weight_factor")?.value ?? 1.0;
    const sf = allNodes.get("slider_factor")?.value ?? 1.0;
    const basePace = ap != null ? (basePaceFromAdjusted(ap, rf * ff * wf, sf) ?? DEFAULT_BASE_PACE) : DEFAULT_BASE_PACE;

    // Decompose contributions: each factor's individual effect on pace (in seconds)
    // The formula is: adjusted = basePace * (1 + (rf * ff * wf - 1) * slider)
    // We decompose the multiplicative product into additive contributions:
    //   readiness contribution = basePace * (rf - 1)
    //   fatigue contribution = basePace * (ff - 1)
    //   weight contribution = basePace * (wf - 1)
    // Then slider scales the combined delta, so slider contribution is the residual.
    const rfDelta = basePace * (rf - 1.0);
    const ffDelta = basePace * (ff - 1.0);
    const wfDelta = basePace * (wf - 1.0);
    // Combined delta before slider: basePace * (rf * ff * wf - 1)
    const combinedDelta = basePace * (rf * ff * wf - 1.0);
    // Slider scales the delta: final delta = combinedDelta * slider
    // So slider contribution = combinedDelta * (slider - 1)
    const sliderDelta = combinedDelta * (sf - 1.0);

    const items = [
      { label: "Readiness", seconds: rfDelta, color: waterfallColor(rfDelta) },
      { label: "Fatigue", seconds: ffDelta, color: waterfallColor(ffDelta) },
      { label: "Weight", seconds: wfDelta, color: waterfallColor(wfDelta) },
      { label: "Slider", seconds: sliderDelta, color: waterfallColor(sliderDelta) },
    ].filter(i => Math.abs(i.seconds) >= 0.05);

    waterfallEl = (
      <PaceWaterfall
        basePace={basePace}
        items={items}
        adjustedPace={node.value!}
      />
    );
  }

  // Build response curve for merge factor nodes (deep tooltip only)
  const MERGE_FACTOR_IDS = ["readiness_factor", "fatigue_factor", "weight_factor"] as const;
  const showResponseCurve =
    depth === "deep" &&
    MERGE_FACTOR_IDS.includes(node.id as (typeof MERGE_FACTOR_IDS)[number]) &&
    node.value != null &&
    allNodes;

  let responseCurveEl: React.ReactNode = null;
  if (showResponseCurve) {
    if (node.id === "readiness_factor") {
      // Derive composite z-score from individual z-scores (equal-weight average)
      const hrvZ = allNodes.get("hrv_z")?.value ?? 0;
      const sleepZ = allNodes.get("sleep_z")?.value ?? 0;
      const rhrZ = allNodes.get("rhr_z")?.value ?? 0;
      const bbZ = allNodes.get("bb_z")?.value ?? 0;
      const count = [allNodes.get("hrv_z"), allNodes.get("sleep_z"), allNodes.get("rhr_z"), allNodes.get("bb_z")]
        .filter((n) => n?.value != null).length;
      const compositeZ = count > 0 ? (hrvZ + sleepZ + rhrZ + bbZ) / count : 0;
      const rf = node.value!;

      // banister's readinessFactorCalc at its anchors. At z = -2 and below it signals a rest day.
      responseCurveEl = (
        <ResponseCurve
          points={curveThrough(readinessFactorCalc, [REST_EDGE_Z, -1, 0, 1], compositeZ, REST_EDGE_Z)}
          currentX={compositeZ}
          currentY={rf}
          xLabel="Composite z-score"
          yLabel="Pace factor"
        />
      );
    } else if (node.id === "fatigue_factor") {
      const tsb = allNodes.get("tsb")?.value ?? 0;
      const ff = node.value!;

      // banister's fatigueFactorCalc at its anchors
      responseCurveEl = (
        <ResponseCurve
          points={curveThrough(fatigueFactorCalc, [-20, -10, 0, 5, 10], tsb)}
          currentX={tsb}
          currentY={ff}
          xLabel="TSB (form)"
          yLabel="Pace factor"
        />
      );
    } else if (node.id === "weight_factor") {
      const CALIBRATION_WEIGHT = DEFAULT_CALIBRATION_WEIGHT_KG;
      const weightEma = allNodes.get("weight_ema")?.value ?? CALIBRATION_WEIGHT;
      const weightDelta = weightEma - CALIBRATION_WEIGHT;
      const wf = node.value!;

      // Weight factor = weight / calibration_weight, expressed as delta from calibration
      responseCurveEl = (
        <ResponseCurve
          points={[
            { x: -5, y: (CALIBRATION_WEIGHT - 5) / CALIBRATION_WEIGHT },
            { x: -2, y: (CALIBRATION_WEIGHT - 2) / CALIBRATION_WEIGHT },
            { x: 0, y: 1.0 },
            { x: 2, y: (CALIBRATION_WEIGHT + 2) / CALIBRATION_WEIGHT },
            { x: 5, y: (CALIBRATION_WEIGHT + 5) / CALIBRATION_WEIGHT },
          ]}
          currentX={weightDelta}
          currentY={wf}
          xLabel="Weight delta (kg)"
          yLabel="Pace factor"
        />
      );
    }
  }

  return (
    <div
      className="absolute z-50 pointer-events-none bg-popover text-popover-foreground border border-border rounded-lg shadow-lg p-3 max-w-xs"
      style={{
        left: x,
        top: y,
        transform: "translate(-50%, -100%)",
      }}
    >
      {/* Quick tooltip: single line */}
      <p className="text-xs leading-relaxed">{node.tooltip.short}</p>

      {/* Deep tooltip: formula + inputs + source */}
      {depth === "deep" && (
        <div className="mt-2 space-y-1.5">
          {node.tooltip.formula && (
            <pre className="text-[10px] font-mono bg-muted/50 rounded px-2 py-1 whitespace-pre-wrap break-words">
              {node.tooltip.formula}
            </pre>
          )}

          {waterfallEl && (
            <div className="mt-2">{waterfallEl}</div>
          )}

          {responseCurveEl && (
            <div className="mt-2">{responseCurveEl}</div>
          )}

          {node.tooltip.inputs && node.tooltip.inputs.length > 0 && (
            <div className="text-[10px] text-muted-foreground">
              <span className="font-medium">Inputs:</span>{" "}
              {node.tooltip.inputs.join(", ")}
            </div>
          )}

          {node.tooltip.source && (
            <p className="text-[10px] italic text-muted-foreground">
              {node.tooltip.source}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
