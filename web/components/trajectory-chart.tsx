"use client";

import { useCallback, useState, useEffect, useRef } from "react";
import {
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
  ReferenceDot,
  Customized,
} from "recharts";
import type { ProjectedDay } from "banister";
import { hmSecondsFromVdot, hmGoalPaces, HM_KM, paceStr, timeStr } from "banister";
import type { ChartTooltipProps } from "@/lib/chart-types";

interface TrajectoryEntry {
  date: string;
  optimal: number;
  /** The Banister VDOT with the fatigue term left out: the VDOT with fresh legs. */
  fitnessOnly?: number | null;
  actual: number | null;
  projectedVdot?: number | null;
  ctl?: number | null;
  readiness?: number | null;
  weightEffect?: number | null;
}

/** One point as this chart plots it: the entry plus the pace and shadow it derives. */
interface TrajectoryPoint {
  date: string;
  optimal: number;
  fitnessOnly: number | null;
  actual: number | null;
  projectedVdot: number | null;
  hmPace: number | null;
  shadow: number | null;
  ctl: number | null;
  readiness: number | null;
  weightEffect: number | null;
}

/** What recharts hands a custom dot renderer. */
interface DotRenderProps {
  cx?: number;
  cy?: number;
  payload?: TrajectoryPoint;
}

/**
 * What recharts hands a custom line `shape`: the plotted points, plus the `data` this chart
 * passes through itself. The points array is readonly and its coordinates are nullable, which
 * is why the renderer below skips a segment whose endpoint has no y.
 */
interface LineShapeProps {
  points?: ReadonlyArray<{ x?: number | null; y?: number | null }>;
  data?: TrajectoryPoint[];
}

interface TrajectoryChartProps {
  data: TrajectoryEntry[];
  raceDate: string;
  today: string;
  goalVdot: number;
  /** Shadow trajectory curve (e.g. delta simulation preview) */
  shadowData?: { date: string; shadow: number }[] | null;
  /** Emitted on chart hover — date string or null when leaving */
  onHoverDate?: (date: string | null) => void;
  /** Projected days from forward simulation — used for formula breakdown in tooltip */
  projectedDays?: ProjectedDay[] | null;
}

// ── VDOT → pace/time conversions (Daniels/Gilbert) ──────────



/** Below this chart width (px) the right-hand axes are hidden and the goal labels move inside. */
const NARROW_PX = 520;
/** Today and Race labels closer than this (px) would be drawn over each other. */
const MARK_LABEL_PX = 48;

function formatHmTime(vdot: number): string {
  return timeStr(hmSecondsFromVdot(vdot));
}

function formatTimeDelta(seconds: number): string {
  return `${seconds >= 0 ? "+" : "-"}${timeStr(Math.abs(seconds))}`;
}

const _PROJECTED_COLOR = "oklch(70% 0.18 200)"; // teal — Banister prediction

// ── Colors for secondary dimension lines ─────────────────────

const DIM_COLORS = {
  ctl: "oklch(65% 0.15 200)",        // blue-ish — fitness / CTL
  readiness: "oklch(65% 0.15 142)",   // green-ish — readiness composite
  weightEffect: "oklch(65% 0.12 50)", // warm — weight effect
} as const;

// ── Gap color utility ────────────────────────────────────────

function gapColor(actual: number, optimal: number): string {
  const gap = actual - optimal;
  if (gap >= -0.5) return "oklch(62% 0.17 142)";     // green — on track
  if (gap >= -1.5) return "oklch(80% 0.18 87)";      // yellow — drifting
  return "oklch(60% 0.22 25)";                         // red — behind
}

// ── Gap-colored dot for the actual line ──────────────────────

function GapDot(props: DotRenderProps) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || payload?.actual == null) return null;

  return (
    <circle
      cx={cx}
      cy={cy}
      r={3}
      fill={gapColor(payload.actual, payload.optimal)}
      stroke="none"
    />
  );
}

// ── Custom active line — renders per-segment gradient ────────

function GradientActiveLine(props: LineShapeProps) {
  const { points, data } = props;
  if (!points || points.length < 2) return null;

  const segments: React.ReactElement[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    // Skip a segment whose endpoints are not both plotted: recharts leaves x or y null for a
    // point with no value, and an SVG line with a null coordinate renders at the origin.
    if (p1?.x == null || p1?.y == null || p2?.x == null || p2?.y == null) continue;

    const d1 = data?.[i];
    const d2 = data?.[i + 1];
    if (!d1 || !d2 || d1.actual == null || d2.actual == null) continue;

    // Use the worse (more behind) gap of the two points for the segment color
    const gap1 = d1.actual - d1.optimal;
    const gap2 = d2.actual - d2.optimal;
    const worstGap = Math.min(gap1, gap2);
    const color =
      worstGap >= -0.5
        ? "oklch(62% 0.17 142)"
        : worstGap >= -1.5
          ? "oklch(80% 0.18 87)"
          : "oklch(60% 0.22 25)";

    segments.push(
      <line
        key={i}
        x1={p1.x}
        y1={p1.y}
        x2={p2.x}
        y2={p2.y}
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
      />,
    );
  }

  return <g>{segments}</g>;
}

// ── Custom tooltip ───────────────────────────────────────────

function makeCustomTooltip(projectedDays?: ProjectedDay[] | null, goalVdot?: number, visibleLines?: Set<string>) {
  return function CustomTooltip({ active, payload }: ChartTooltipProps<TrajectoryPoint>) {
    if (!active || !payload?.length) return null;

    const data = payload[0]?.payload;
    if (!data) return null;

    const optimal = data.optimal;
    const fitnessOnly = data.fitnessOnly;
    const actual = data.actual;
    const _projected = data.projectedVdot;
    const shadow = data.shadow;
    const gap = actual !== null && actual !== undefined ? (optimal - actual).toFixed(1) : null;
    const dateStr = new Date(data.date + "T00:00:00").toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });

    const projectedDay = projectedDays?.find(p => p.dayDate === data.date);

    const hmPaceVisible = !visibleLines || visibleLines.has("hmPace");
    // Use the actual plotted hmPace value (merge-adjusted, from forward simulation)
    const hmPaceSecKm: number | null = data.hmPace;
    // Total HM time from the plotted pace
    const hmTimeSec = hmPaceSecKm != null ? hmPaceSecKm * HM_KM : null;
    const goalHmSec = goalVdot ? hmSecondsFromVdot(goalVdot) : null;
    const hmGapSec = hmTimeSec != null && goalHmSec != null ? hmTimeSec - goalHmSec : null;

    return (
      <div
        style={{
          backgroundColor: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          fontSize: "12px",
          color: "var(--card-foreground)",
          padding: "8px 12px",
          maxWidth: 260,
        }}
      >
        <div className="font-medium mb-1">{dateStr}</div>
        <div className="space-y-0.5 text-[11px]">
          {(!visibleLines || visibleLines.has("optimal")) && (
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Banister VDOT</span>
              <span className="font-mono tabular-nums">{optimal?.toFixed(1)}</span>
            </div>
          )}
          {fitnessOnly != null && (!visibleLines || visibleLines.has("fitnessOnly")) && (
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Fresh-legs VDOT</span>
              <span className="font-mono tabular-nums">{fitnessOnly.toFixed(1)}</span>
            </div>
          )}
          {actual !== null && actual !== undefined && (!visibleLines || visibleLines.has("actual")) && (
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Actual VDOT</span>
              <span className="font-mono tabular-nums">{actual?.toFixed(1)}</span>
            </div>
          )}
          {/* projectedVdot merged into optimal — both use full Banister model */}
          {gap !== null && (!visibleLines || (visibleLines.has("optimal") && visibleLines.has("actual"))) && (
            <div className="flex justify-between gap-4 border-t border-border/50 pt-0.5 mt-0.5">
              <span className="text-muted-foreground">Gap (actual)</span>
              <span
                className="font-mono tabular-nums"
                style={{
                  color:
                    Number(gap) > 0
                      ? "oklch(60% 0.22 25)"
                      : "oklch(62% 0.17 142)",
                }}
              >
                {Number(gap) > 0 ? "+" : ""}
                {gap}
              </span>
            </div>
          )}
          {shadow != null && (!visibleLines || visibleLines.has("shadow")) && (
            <div className="flex justify-between gap-4 border-t border-border/50 pt-0.5 mt-0.5">
              <span style={{ color: "oklch(80% 0.15 85)" }}>What-if</span>
              <span className="font-mono tabular-nums" style={{ color: "oklch(80% 0.15 85)" }}>
                {shadow.toFixed(1)}
              </span>
            </div>
          )}
          {/* HM race time vs goal */}
          {hmPaceSecKm != null && hmPaceVisible && (
            <div className="border-t border-border/50 pt-1 mt-1 space-y-0.5">
              <div className="flex justify-between gap-4">
                <span style={{ color: HM_PACE_COLOR }}>HM pace</span>
                <span className="font-mono tabular-nums" style={{ color: HM_PACE_COLOR }}>
                  {paceStr(hmPaceSecKm)}/km
                </span>
              </div>
              {hmTimeSec != null && (
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">Predicted HM</span>
                  <span className="font-mono tabular-nums font-medium">
                    {timeStr(hmTimeSec)}
                  </span>
                </div>
              )}
              {goalVdot != null && (
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">Goal HM</span>
                  <span className="font-mono tabular-nums">
                    {formatHmTime(goalVdot)}
                  </span>
                </div>
              )}
              {hmGapSec != null && (
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">Gap</span>
                  <span
                    className="font-mono tabular-nums font-medium"
                    style={{
                      color: hmGapSec > 0
                        ? "oklch(60% 0.22 25)"
                        : "oklch(62% 0.17 142)",
                    }}
                  >
                    {formatTimeDelta(hmGapSec)}
                  </span>
                </div>
              )}
            </div>
          )}
          {/* Secondary dimension values */}
          {(
            (data.ctl != null && (!visibleLines || visibleLines.has("ctl"))) ||
            (data.readiness != null && (!visibleLines || visibleLines.has("readiness"))) ||
            (data.weightEffect != null && (!visibleLines || visibleLines.has("weightEffect")))
          ) && (
            <div className="border-t border-border/50 pt-0.5 mt-0.5 space-y-0.5">
              {data.ctl != null && (!visibleLines || visibleLines.has("ctl")) && (
                <div className="flex justify-between gap-4">
                  <span style={{ color: DIM_COLORS.ctl }}>Fitness (CTL)</span>
                  <span className="font-mono tabular-nums" style={{ color: DIM_COLORS.ctl }}>
                    {(data.ctl * 100).toFixed(0)}%
                  </span>
                </div>
              )}
              {data.readiness != null && (!visibleLines || visibleLines.has("readiness")) && (
                <div className="flex justify-between gap-4">
                  <span style={{ color: DIM_COLORS.readiness }}>Readiness</span>
                  <span className="font-mono tabular-nums" style={{ color: DIM_COLORS.readiness }}>
                    {(data.readiness * 100).toFixed(0)}%
                  </span>
                </div>
              )}
              {data.weightEffect != null && (!visibleLines || visibleLines.has("weightEffect")) && (
                <div className="flex justify-between gap-4">
                  <span style={{ color: DIM_COLORS.weightEffect }}>Weight Effect</span>
                  <span className="font-mono tabular-nums" style={{ color: DIM_COLORS.weightEffect }}>
                    {(data.weightEffect * 100).toFixed(0)}%
                  </span>
                </div>
              )}
            </div>
          )}
          {/* Formula breakdown from forward simulation — only when VDOT/pace lines visible */}
          {projectedDay && visibleLines && (visibleLines.has("optimal") || visibleLines.has("actual")) && (
            <div className="mt-1 pt-1 border-t border-border/30 space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Formula</div>
              <div className="text-xs grid grid-cols-2 gap-x-3 gap-y-0.5">
                <span className="text-muted-foreground">Readiness</span>
                <span className="font-mono">
                  {/* -1 is a REST-day sentinel (critically low readiness), not a
                      real multiplier — render it as REST rather than "-1.0000x". */}
                  {projectedDay.readinessFactor === -1 ? "rest" : `${projectedDay.readinessFactor.toFixed(4)}x`}
                </span>
                <span className="text-muted-foreground">Fatigue</span>
                <span className="font-mono">{projectedDay.fatigueFactor.toFixed(4)}x</span>
                <span className="text-muted-foreground">Weight</span>
                <span className="font-mono">{projectedDay.weightFactor.toFixed(4)}x</span>
                <span className="text-muted-foreground">Combined</span>
                <span className="font-mono font-bold">{projectedDay.combinedFactor.toFixed(4)}x</span>
              </div>
              <div className="text-xs">
                <span className={
                  projectedDay.trafficLight === "green" ? "text-green-400"
                  : projectedDay.trafficLight === "yellow" ? "text-yellow-400"
                  : "text-red-400"
                }>
                  {projectedDay.trafficLight.toUpperCase()}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };
}

// ── Line visibility definitions ──────────────────────────────

const HM_PACE_COLOR = "oklch(70% 0.18 330)"; // pink-purple
// Dark violet: told apart from every other line of this chart (the blue Banister line, the green
// actual line, the pace, fitness, readiness and weight lines, the what-if) in normal vision and in
// red-green color blindness, on the dark and the light surface (dataviz palette validator, #1286).
const FRESH_LEGS_COLOR = "oklch(52% 0.12 305)";

const TRAJECTORY_LINES = [
  { key: "optimal", label: "Banister VDOT", color: "oklch(65% 0.15 250)" },
  { key: "fitnessOnly", label: "Fresh-legs VDOT", color: FRESH_LEGS_COLOR },
  { key: "actual", label: "Actual VDOT", color: "oklch(62% 0.17 142)" },
  { key: "hmPace", label: "Expected HM pace", color: HM_PACE_COLOR },
  { key: "shadow", label: "What-if", color: "oklch(80% 0.15 85)" },
  { key: "ctl", label: "Fitness (CTL)", color: DIM_COLORS.ctl },
  { key: "readiness", label: "Readiness", color: DIM_COLORS.readiness },
  { key: "weightEffect", label: "Weight Effect", color: DIM_COLORS.weightEffect },
] as const;

/** The lines the chart had before it remembered which lines a saved choice knew about. */
const FIRST_LINES = ["optimal", "actual", "hmPace", "shadow", "ctl", "readiness", "weightEffect"];

function LineVisibilityDropdown({
  visible,
  onToggle,
  availableKeys,
}: {
  visible: Set<string>;
  onToggle: (key: string) => void;
  availableKeys: Set<string>;
}) {
  const [open, setOpen] = useState(false);
  const available = TRAJECTORY_LINES.filter((l) => availableKeys.has(l.key));
  const activeCount = available.filter((l) => visible.has(l.key)).length;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-[11px] px-2 py-0.5 rounded border border-border bg-card text-muted-foreground hover:text-foreground transition-colors"
      >
        Lines ({activeCount}/{available.length})
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div className="absolute right-0 top-full mt-1 z-50 bg-card border border-border rounded-md shadow-lg py-1 min-w-[180px]" onClick={(e) => e.stopPropagation()}>
            {available.map((l) => (
              <label
                key={l.key}
                className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 cursor-pointer text-[11px]"
              >
                <input
                  type="checkbox"
                  checked={visible.has(l.key)}
                  onChange={() => onToggle(l.key)}
                  className="rounded border-border"
                />
                <span
                  className="w-3 h-0.5 rounded-full shrink-0"
                  style={{ backgroundColor: l.color }}
                />
                <span className="text-foreground">{l.label}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Main chart component ─────────────────────────────────────

export function TrajectoryChart({
  data,
  raceDate,
  today,
  goalVdot,
  shadowData,
  onHoverDate,
  projectedDays,
}: TrajectoryChartProps) {
  const STORAGE_KEY = "trajectory-visible-lines";
  // The lines the saved choice already knew about. A line added later starts visible, instead of
  // being read as one the reader turned off (#1286). A choice saved before this list existed knew
  // the first seven lines.
  const KNOWN_KEY = "trajectory-known-lines";
  const wrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setChartWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [visible, setVisible] = useState<Set<string>>(() => {
    const defaults = new Set<string>(TRAJECTORY_LINES.map((l) => l.key));
    if (typeof window === "undefined") return defaults;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        // Filter out removed keys (like projectedVdot which was merged into optimal)
        const validKeys = defaults;
        const filtered = (JSON.parse(saved) as string[]).filter((k) => validKeys.has(k));
        const knownRaw = localStorage.getItem(KNOWN_KEY);
        const known = new Set<string>(knownRaw ? (JSON.parse(knownRaw) as string[]) : FIRST_LINES);
        const added = [...validKeys].filter((k) => !known.has(k));
        const next = [...filtered, ...added];
        return next.length > 0 ? new Set<string>(next) : defaults;
      }
    } catch { /* ignore */ }
    return defaults;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...visible]));
      localStorage.setItem(KNOWN_KEY, JSON.stringify(TRAJECTORY_LINES.map((l) => l.key)));
    } catch { /* ignore */ }
  }, [visible]);

  function toggleLine(key: string) {
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Hover handlers for date emission (before the early return below: hooks run in the same
  // order on every render).
  const handleMouseMove = useCallback(
    (state: { activeLabel?: string | number } | undefined) => {
      if (onHoverDate && state?.activeLabel) {
        onHoverDate(String(state.activeLabel));
      }
    },
    [onHoverDate],
  );

  const handleMouseLeave = useCallback(() => {
    if (onHoverDate) onHoverDate(null);
  }, [onHoverDate]);

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[200px] text-muted-foreground text-sm">
        No trajectory data yet
      </div>
    );
  }

  // Merge shadow data into chart data by date
  const shadowMap = new Map<string, number>();
  if (shadowData) {
    for (const s of shadowData) {
      shadowMap.set(s.date, s.shadow);
    }
  }

  // HM pace: derived directly from Banister VDOT (no merge factors —
  // the Banister model already accounts for fatigue via k2 term;
  // merge factors are for per-workout pace adjustments, not trajectory trend)
  const chartData = data.map((d) => {
    let hmPace: number | null = null;
    if (d.optimal > 0) {
      hmPace = hmGoalPaces(d.optimal).B;
    }
    return {
      date: d.date,
      optimal: Number(d.optimal.toFixed(1)),
      fitnessOnly: d.fitnessOnly != null ? Number(Number(d.fitnessOnly).toFixed(1)) : null,
      actual: d.actual !== null ? Number(Number(d.actual).toFixed(1)) : null,
      projectedVdot: d.projectedVdot != null ? Number(Number(d.projectedVdot).toFixed(1)) : null,
      hmPace,
      shadow: shadowMap.get(d.date) ?? null,
      ctl: d.ctl ?? null,
      readiness: d.readiness ?? null,
      weightEffect: d.weightEffect ?? null,
    };
  });

  // Check if we have any secondary dimension data
  const hasCTL = chartData.some((d) => d.ctl !== null);
  const hasReadiness = chartData.some((d) => d.readiness !== null);
  const hasWeightEffect = chartData.some((d) => d.weightEffect !== null);
  const hasSecondary = (hasCTL && visible.has("ctl")) || (hasReadiness && visible.has("readiness")) || (hasWeightEffect && visible.has("weightEffect"));

  // Build set of available line keys (only lines that have data)
  const availableKeys = new Set<string>(["optimal"]);
  if (chartData.some((d) => d.fitnessOnly !== null)) availableKeys.add("fitnessOnly");
  if (chartData.some((d) => d.actual !== null)) availableKeys.add("actual");
  if (chartData.some((d) => d.hmPace !== null)) availableKeys.add("hmPace");
  if (shadowData && shadowData.length > 0) availableKeys.add("shadow");
  if (hasCTL) availableKeys.add("ctl");
  if (hasReadiness) availableKeys.add("readiness");
  if (hasWeightEffect) availableKeys.add("weightEffect");

  const showHmPaceAxis = visible.has("hmPace") && chartData.some((d) => d.hmPace !== null);

  // "You Are Here" — find the current VDOT at or nearest to today
  const todayEntry = chartData.find((d) => d.date === today);
  // Find the most recent actual VDOT on or before today
  const pastActuals = chartData.filter((d) => d.date <= today && d.actual !== null);
  const currentActual = pastActuals.length > 0 ? pastActuals[pastActuals.length - 1] : null;
  const youAreHereVdot = todayEntry?.actual ?? currentActual?.actual ?? null;
  const youAreHereDate = todayEntry?.actual != null ? today : currentActual?.date ?? null;
  const gapToGoal = youAreHereVdot != null ? (goalVdot - youAreHereVdot) : null;

  // Compute taper start date: 12 days before race date. A UTC midnight, because the date is read
  // back with toISOString, and a local one starts the taper a day early east of UTC.
  const raceMs = new Date(raceDate + "T00:00:00Z").getTime();
  const taperStartMs = raceMs - 12 * 86400000;
  const taperStartDate = new Date(taperStartMs).toISOString().split("T")[0];
  // Only show taper region if it falls within chart range
  const chartDates = chartData.map((d) => d.date);
  const showTaper = chartDates.includes(raceDate) || chartDates[chartDates.length - 1] >= taperStartDate;

  // S-curve inflection point at 40% of plan duration: S(t) = 1/(1+e^{-8(t-0.4)})
  const planStartMs = new Date(chartData[0].date + "T00:00:00Z").getTime();
  const planDurationMs = raceMs - planStartMs;
  const inflectionMs = planStartMs + planDurationMs * 0.4;
  const _inflectionDate = new Date(inflectionMs).toISOString().split("T")[0];
  // Find the optimal VDOT at the inflection point (nearest date)
  const inflectionEntry = chartData.reduce((best, d) => {
    const dMs = new Date(d.date + "T00:00:00Z").getTime();
    const bestMs = new Date(best.date + "T00:00:00Z").getTime();
    return Math.abs(dMs - inflectionMs) < Math.abs(bestMs - inflectionMs) ? d : best;
  });
  const inflectionVdot = inflectionEntry?.optimal ?? null;

  // Race-day fitness VDOT for annotation (performance potential)
  const raceDayEntry = chartData.find((d) => d.date === raceDate);
  const raceDayProjectedVdot = raceDayEntry?.optimal ?? null;

  // Goal VDOT tiers — A = goalVdot prop, B and C are progressively easier
  const goalA = goalVdot;
  const goalB = goalVdot - 2;
  const goalC = goalVdot - 3.5;

  // At a phone width the right-hand axes and the goal labels beside the plot left it about 130 px,
  // so the date labels and the Today and Race labels were drawn over each other (#1328). Below
  // NARROW_PX the right axes are hidden, the goal labels move inside the plot, and the zone labels
  // (which the band colours already show) are left out.
  const narrow = chartWidth > 0 && chartWidth < NARROW_PX;
  // The x-axis holds workout days, not calendar days, so how far apart Today and Race are drawn is
  // their distance in positions. Close together, Race is labelled at the bottom so the two can be read.
  const todayIdx = chartData.findIndex((d) => d.date >= today);
  const raceIdx = chartData.findIndex((d) => d.date >= raceDate);
  const plotPx = Math.max(chartWidth - 60 - (narrow ? 8 : (hasSecondary || showHmPaceAxis) ? 50 : 20), 0);
  const markGapPx = todayIdx >= 0 && raceIdx >= 0 && chartData.length > 1
    ? (Math.abs(raceIdx - todayIdx) / (chartData.length - 1)) * plotPx
    : Infinity;
  // A marker in the right-hand fifth of a narrow chart has no margin to centre its label in, so the
  // label sits to the left of it instead of being cut off at the edge.
  const nearRight = (date: string | null) => {
    if (!narrow || !date || chartData.length < 2) return false;
    const i = chartData.findIndex((d) => d.date >= date);
    return i < 0 || i / (chartData.length - 1) > 0.8;
  };
  // On a line, which has no width, recharts draws an "insideTopRight" label ending at the line, so
  // to its left ("insideTopLeft" would start at the line and run off the edge).
  const todayLabelPosition = nearRight(today) ? "insideTopRight" : "top";
  const raceLabelPosition = markGapPx < MARK_LABEL_PX
    ? (nearRight(raceDate) ? "insideBottomRight" : "insideBottom")
    : (nearRight(raceDate) ? "insideTopRight" : "top");

  return (
    <div ref={wrapRef}>
    <div className="flex justify-end mb-1" onClick={(e) => e.stopPropagation()}>
      <LineVisibilityDropdown visible={visible} onToggle={toggleLine} availableKeys={availableKeys} />
    </div>
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart
        data={chartData}
        margin={{ top: 18, right: narrow ? 8 : (hasSecondary || showHmPaceAxis) ? 50 : 20, left: 0, bottom: 5 }}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        <CartesianGrid
          strokeDasharray="3 3"
          stroke="var(--border)"
          opacity={0.3}
          vertical={false}
        />
        {/* VDOT explanation annotation */}
        <Customized
          component={() => (
            <text x={50} y={14} className="text-[9px] fill-muted-foreground" opacity={0.6}>
              Higher VDOT = faster race pace
            </text>
          )}
        />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
          tickLine={false}
          tickFormatter={(d: string) => {
            const dt = new Date(d + "T00:00:00");
            return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
          }}
          // As many date labels as fit without touching, always the first and the last.
          interval="preserveStartEnd"
          minTickGap={28}
        />
        <YAxis
          yAxisId="vdot"
          className="text-[10px]"
          tickLine={false}
          domain={["auto", "auto"]}
          label={{
            value: "VDOT (Daniels index)",
            angle: -90,
            position: "insideLeft",
            fontSize: 10,
            fill: "var(--muted-foreground)",
            offset: -5,
          }}
        />
        {/* Secondary Y-axis for normalized 0-1 dimensions */}
        {hasSecondary && (
          <YAxis
            yAxisId="norm"
            orientation="right"
            hide={narrow}
            domain={[0, 1]}
            tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
            tickLine={false}
            tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`}
            width={35}
          />
        )}
        {/* Pace Y-axis (sec/km) — reversed so faster pace is higher */}
        {showHmPaceAxis && (
          <YAxis
            yAxisId="pace"
            orientation="right"
            hide={narrow}
            tick={hasSecondary ? false : { fontSize: 9, fill: HM_PACE_COLOR }}
            tickLine={false}
            reversed
            domain={["dataMin - 5", "dataMax + 5"]}
            tickFormatter={(v: number) => {
              const t = Math.round(v); // round total seconds first so :60 can't render
              const m = Math.floor(t / 60);
              const s = t % 60;
              return `${m}:${String(s).padStart(2, "0")}`;
            }}
            width={hasSecondary ? 0 : 40}
          />
        )}
        <Tooltip content={makeCustomTooltip(projectedDays, goalVdot, visible)} />

        {/* Taper region annotation */}
        {showTaper && (
          <ReferenceArea
            yAxisId="vdot"
            x1={taperStartDate}
            x2={raceDate}
            fill="oklch(65% 0.08 250)"
            fillOpacity={0.1}
            label={narrow ? undefined : {
              value: "Taper",
              position: "insideTop",
              fontSize: 9,
              fill: "oklch(65% 0.12 250)",
            }}
          />
        )}

        {/* Today line — prominent vertical indicator */}
        <ReferenceLine
          yAxisId="vdot"
          x={today}
          stroke="oklch(80% 0.2 85)"
          strokeWidth={2}
          strokeOpacity={0.7}
          label={{
            value: "Today",
            position: todayLabelPosition,
            fontSize: 10,
            fill: "oklch(80% 0.2 85)",
            fontWeight: 600,
          }}
        />
        <ReferenceLine
          yAxisId="vdot"
          x={raceDate}
          stroke="oklch(60% 0.2 300)"
          strokeDasharray="3 3"
          strokeOpacity={0.6}
          label={{
            value: "Race",
            position: raceLabelPosition,
            fontSize: 9,
            fill: "oklch(60% 0.2 300)",
          }}
        />
        {/* ── Goal zone bands (subtle horizontal areas) ── */}
        <ReferenceArea
          yAxisId="vdot"
          y1={goalA}
          y2={goalB}
          fill="oklch(65% 0.08 142)"
          fillOpacity={0.06}
          label={narrow ? undefined : {
            value: "A goal zone",
            position: "insideTopRight",
            fontSize: 8,
            fill: "oklch(62% 0.12 142)",
          }}
        />
        <ReferenceArea
          yAxisId="vdot"
          y1={goalB}
          y2={goalC}
          fill="oklch(65% 0.08 87)"
          fillOpacity={0.06}
          label={narrow ? undefined : {
            value: "B goal zone",
            position: "insideTopRight",
            fontSize: 8,
            fill: "oklch(65% 0.12 87)",
          }}
        />
        {/* Goal tier lines at the boundaries */}
        <ReferenceLine
          yAxisId="vdot"
          y={goalA}
          stroke="oklch(62% 0.17 142)"
          strokeDasharray="2 4"
          strokeOpacity={0.4}
          label={{
            value: `A (${formatHmTime(goalA)})`,
            position: narrow ? "insideTopLeft" : "right",
            fontSize: 8,
            fill: "oklch(62% 0.17 142)",
          }}
        />
        <ReferenceLine
          yAxisId="vdot"
          y={goalB}
          stroke="oklch(65% 0.15 250)"
          strokeDasharray="2 4"
          strokeOpacity={0.4}
          label={{
            value: `B (${formatHmTime(goalB)})`,
            position: narrow ? "insideTopLeft" : "right",
            fontSize: 8,
            fill: "oklch(65% 0.15 250)",
          }}
        />
        <ReferenceLine
          yAxisId="vdot"
          y={goalC}
          stroke="oklch(80% 0.18 87)"
          strokeDasharray="2 4"
          strokeOpacity={0.4}
          label={{
            value: `C (${formatHmTime(goalC)})`,
            position: narrow ? "insideTopLeft" : "right",
            fontSize: 8,
            fill: "oklch(80% 0.18 87)",
          }}
        />

        {/* S-curve inflection marker at 40% of plan duration (left out on a narrow chart, where it covers the markers) */}
        {inflectionVdot != null && !narrow && (
          <ReferenceDot
            yAxisId="vdot"
            x={inflectionEntry.date}
            y={inflectionVdot}
            r={0}
            label={{
              value: "S-curve inflection",
              position: "top",
              fill: "oklch(60% 0.1 250)",
              fontSize: 9,
            }}
          />
        )}

        {/* Optimal VDOT — dashed line */}
        {visible.has("optimal") && (
          <Line
            yAxisId="vdot"
            type="monotone"
            dataKey="optimal"
            stroke="oklch(65% 0.15 250)"
            strokeWidth={2}
            strokeDasharray="6 3"
            dot={false}
            name="optimal"
          />
        )}

        {/* Fresh-legs VDOT: the Banister line without its fatigue term, dotted */}
        {visible.has("fitnessOnly") && (
          <Line
            yAxisId="vdot"
            type="monotone"
            dataKey="fitnessOnly"
            stroke={FRESH_LEGS_COLOR}
            strokeWidth={2}
            strokeDasharray="2 3"
            dot={false}
            connectNulls
            name="fitnessOnly"
          />
        )}

        {/* Actual VDOT — per-segment gradient coloring via custom shape */}
        {visible.has("actual") && (
          <Line
            yAxisId="vdot"
            type="monotone"
            dataKey="actual"
            stroke="oklch(62% 0.17 142)"
            strokeWidth={2.5}
            dot={<GapDot />}
            connectNulls
            name="actual"
            shape={(lineProps: LineShapeProps) => (
              <GradientActiveLine {...lineProps} data={chartData} />
            )}
          />
        )}

        {/* projectedVdot merged into optimal — both use same Banister model */}

        {/* Shadow / what-if curve (only rendered when shadow data exists) */}
        {visible.has("shadow") && shadowData && shadowData.length > 0 && (
          <Line
            yAxisId="vdot"
            type="monotone"
            dataKey="shadow"
            stroke="oklch(80% 0.15 85)"
            strokeWidth={2}
            strokeDasharray="6 3"
            strokeOpacity={0.5}
            dot={false}
            connectNulls
            name="shadow"
          />
        )}

        {/* You Are Here — prominent marker at current position */}
        {visible.has("actual") && youAreHereDate && youAreHereVdot != null && (
          <ReferenceDot
            yAxisId="vdot"
            x={youAreHereDate}
            y={youAreHereVdot}
            r={6}
            fill="oklch(80% 0.2 85)"
            stroke="white"
            strokeWidth={2}
            label={{
              value: `VDOT ${youAreHereVdot.toFixed(1)}${gapToGoal != null && gapToGoal > 0 ? ` (gap: ${gapToGoal.toFixed(1)})` : gapToGoal != null ? " ✓ on target" : ""}`,
              position: nearRight(youAreHereDate) ? "left" : "top",
              fontSize: 9,
              fill: "oklch(80% 0.2 85)",
              offset: 12,
            }}
          />
        )}

        {/* Race-day predicted HM time annotation */}
        {visible.has("optimal") && raceDayProjectedVdot != null && (
          <ReferenceDot
            yAxisId="vdot"
            x={raceDate}
            y={raceDayProjectedVdot}
            r={5}
            fill="oklch(65% 0.15 250)"
            stroke="white"
            strokeWidth={1.5}
            label={{
              value: `HM ≈ ${formatHmTime(raceDayProjectedVdot)}`,
              position: "left",
              fontSize: 9,
              fill: "oklch(65% 0.15 250)",
              fontWeight: 600,
              offset: 8,
            }}
          />
        )}

        {/* ── Expected HM pace line ── */}
        {showHmPaceAxis && (
          <Line
            yAxisId="pace"
            type="monotone"
            dataKey="hmPace"
            stroke={HM_PACE_COLOR}
            strokeWidth={2}
            dot={false}
            connectNulls
            name="Expected HM pace"
          />
        )}

        {/* ── Secondary dimension lines (thin, semi-transparent) ── */}
        {hasCTL && visible.has("ctl") && (
          <Line
            yAxisId="norm"
            type="monotone"
            dataKey="ctl"
            stroke={DIM_COLORS.ctl}
            strokeWidth={1}
            strokeOpacity={0.5}
            dot={false}
            connectNulls
            name="CTL"
          />
        )}
        {hasReadiness && visible.has("readiness") && (
          <Line
            yAxisId="norm"
            type="monotone"
            dataKey="readiness"
            stroke={DIM_COLORS.readiness}
            strokeWidth={1}
            strokeOpacity={0.5}
            dot={false}
            connectNulls
            name="Readiness"
          />
        )}
        {hasWeightEffect && visible.has("weightEffect") && (
          <Line
            yAxisId="norm"
            type="monotone"
            dataKey="weightEffect"
            stroke={DIM_COLORS.weightEffect}
            strokeWidth={1}
            strokeOpacity={0.5}
            dot={false}
            connectNulls
            name="Weight"
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
    </div>
  );
}
