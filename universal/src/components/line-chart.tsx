import { Fragment, useState, type ReactNode } from "react";
import { View, Pressable, type LayoutChangeEvent, type GestureResponderEvent, Platform, type ViewProps, type PointerEvent } from "react-native";
import Svg, { Polyline, Polygon, Line, Circle, Rect, Text as SvgText } from "react-native-svg";
import { Text, Modal } from "soma-style";

/**
 * One data series on a LineChart. Values align to a shared x-index; `null` is a gap.
 * - mode "line": connected polyline · mode "dots": a dot per non-null point
 * - axis "right": scaled to a secondary right-hand y-axis (dual-axis charts)
 * - sizes: per-point radius for dots mode (scatter with variable dot size)
 */
export interface ChartSeries {
  values: (number | null)[];
  color: string;
  width?: number;
  dashed?: boolean;
  mode?: "line" | "dots" | "bars";
  label?: string;
  axis?: "left" | "right";
  sizes?: (number | null)[];
  /** Fill under the line down to the plot floor (web's elevation Area). */
  area?: boolean;
  /** Bar series with the same stack key pile up per x index (web's stacked BarChart). */
  stack?: string;
  /** Per-index fill opacity for bars (web fades days outside the current window, soma#782). */
  opacities?: (number | null)[];
  /** dots mode: ring instead of disc, for a value that is an estimate (soma#891). */
  hollow?: boolean;
}

export interface LineChartProps {
  series: ChartSeries[];
  /** x labels aligned to the value index. */
  labels?: string[];
  /** Where each index stands on the x axis (a time, for uneven days), ascending. Without it every
   *  index takes the same width (soma#1443). */
  xs?: number[];
  height?: number;
  /** Format a left-axis y value (also the reference-line labels). */
  yFormat?: (v: number) => string;
  /** Format a right-axis y value (dual-axis). */
  yFormatRight?: (v: number) => string;
  /** A dashed horizontal reference (goal / average / threshold). `label` is drawn at the right edge, like web's ReferenceLine labels (soma#756). */
  refLine?: { y: number; color?: string; label?: string };
  refLines?: { y: number; color?: string; dashed?: boolean; label?: string }[];
  /** Translucent horizontal zones (e.g. Ready ≥70 / Moderate 40–70 bands). */
  refAreas?: { y1: number; y2: number; color: string; opacity?: number }[];
  yMin?: number;
  yMax?: number;
  /** Number of evenly-spaced x labels to draw (default 2 = first + last). */
  xTicks?: number;
  /** Number of evenly spaced left-axis labels (default 2 = the two ends). Web's charts label
   *  intermediate ticks; a clock axis with only its two ends reads as a two-hour window. */
  yTicks?: number;
  /** Enable tap/drag to read the exact value(s) at a point. */
  interactive?: boolean;
  /** Flip the left axis so smaller values sit higher (web's reversed pace axis). */
  invertY?: boolean;
  /** Vertical bands between two x indices, drawn under the series (web's ReferenceArea per exercise block). */
  xBands?: { i0: number; i1: number; color: string; opacity?: number }[];
  /** Vertical guide lines at an x index (exercise / set boundaries). */
  xLines?: { i: number; color?: string; dashed?: boolean }[];
  /** Fill between two series (by index) — web's bedtime→wake band (soma#772). */
  bands?: { a: number; b: number; color: string; opacity?: number }[];
}

const VBW = 320;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** ISO date → "Mon D" (used by the interactive callout when labels look like dates). */
export function chartDateLabel(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  return m && d ? `${MONTHS[m - 1]} ${d}` : iso;
}

/** A compact react-native-svg line/scatter chart with y-axis labels, dated x
 *  ticks, an optional right axis, and optional tap-to-read cursor + callout. */
export function LineChart(props: LineChartProps) {
  const { series, labels, xs, height = 120, yFormat, yFormatRight, refLine, refLines, refAreas, yMin, yMax, xTicks, yTicks, interactive, invertY, xBands, xLines, bands } = props;
  const fmtL = yFormat ?? ((v: number) => String(Math.round(v)));
  const fmtR = yFormatRight ?? fmtL;
  const [active, setActive] = useState<number | null>(null);
  const [plotW, setPlotW] = useState(0);

  const leftS = series.filter((s) => s.axis !== "right");
  const rightS = series.filter((s) => s.axis === "right");
  const gather = (ss: ChartSeries[], extra: number[] = []) => {
    const all = [...extra];
    for (const s of ss) for (const v of s.values) if (v != null && isFinite(v)) all.push(v);
    return all;
  };
  const lExtra: number[] = [];
  // Stacked bars: the axis must reach the summed height per index.
  const stackTops = new Map<string, number[]>();
  for (const s of series) if (s.mode === "bars" && s.stack) {
    const acc = stackTops.get(s.stack) ?? [];
    s.values.forEach((v, i) => { acc[i] = (acc[i] ?? 0) + (v != null && isFinite(v) ? v : 0); });
    stackTops.set(s.stack, acc);
  }
  for (const tops of stackTops.values()) for (const t of tops) if (t != null && isFinite(t)) lExtra.push(t);
  if (refLine && isFinite(refLine.y)) lExtra.push(refLine.y);
  if (refLines) for (const r of refLines) if (isFinite(r.y)) lExtra.push(r.y);
  if (refAreas) for (const a of refAreas) { if (isFinite(a.y1)) lExtra.push(a.y1); if (isFinite(a.y2)) lExtra.push(a.y2); }
  const lAll = gather(leftS, lExtra);
  const rAll = gather(rightS);

  if (lAll.length + rAll.length < 2) {
    return (
      <View style={{ height }} className="items-center justify-center">
        <Text variant="micro" className="text-text-muted">Not enough data yet.</Text>
      </View>
    );
  }

  let loL = yMin != null ? yMin : Math.min(...lAll);
  let hiL = yMax != null ? yMax : Math.max(...lAll);
  if (hiL === loL) {
    // A flat or single-valued series would collapse the axis to one label ("-1k / -1k");
    // pad it so the value sits mid-plot and the two ticks differ (soma#782).
    const pad = Math.abs(hiL) * 0.1 || 1;
    if (yMin == null) loL -= pad;
    if (yMax == null) hiL += pad;
  }
  const rangeL = hiL - loL || 1;
  const loR = rAll.length ? Math.min(...rAll) : 0;
  const hiR = rAll.length ? Math.max(...rAll) : 1;
  const rangeR = hiR - loR || 1;
  const padTop = 6;
  const padBottom = 6;
  const plotH = height - padTop - padBottom;
  const n = Math.max(...series.map((s) => s.values.length));
  const xSpan = xs && xs.length === n && n > 1 ? xs[n - 1] - xs[0] : 0;
  /** An index's place on the x axis, 0 at the left edge and 1 at the right. */
  const fracAt = (i: number) => (n <= 1 ? 0 : xSpan > 0 ? (xs![i] - xs![0]) / xSpan : i / (n - 1));
  const xAt = (i: number) => fracAt(i) * VBW;
  /** The index nearest to a place on the x axis. */
  const nearest = (f: number) => {
    if (xSpan <= 0) return Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))));
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(fracAt(i) - f) < Math.abs(fracAt(best) - f)) best = i;
    return best;
  };
  const yAtL = (v: number) => padTop + (invertY ? (v - loL) / rangeL : 1 - (v - loL) / rangeL) * plotH;
  const yAtR = (v: number) => padTop + (1 - (v - loR) / rangeR) * plotH;
  const yOf = (s: ChartSeries, v: number) => (s.axis === "right" ? yAtR(v) : yAtL(v));

  // x tick indices
  const tickCount = xTicks && xTicks > 2 ? Math.min(xTicks, n) : 2;
  const tickIdx = labels && labels.length >= 2
    ? (tickCount <= 2 ? [0, n - 1] : Array.from({ length: tickCount }, (_, k) => nearest(k / (tickCount - 1))))
    : [];

  const onTouchAt = (x: number) => {
    if (!interactive || plotW <= 0 || n <= 1) return;
    setActive(nearest(x / plotW));
  };
  const onLayout = (e: LayoutChangeEvent) => setPlotW(e.nativeEvent.layout.width);
  // SVG text is invisible to the accessibility tree; expose the reference labels so a
  // screen reader (and the Maestro device flow) can read "10K goal", "avg 52", … (soma#756).
  const refLabels = [...(refLine ? [refLine] : []), ...(refLines ?? [])].map((r) => r.label).filter((l): l is string => !!l);
  // Native drives the cursor through the responder system; react-native-web 0.20+ dropped that
  // system, so on web the same View takes pointer events instead (the responder props would
  // otherwise land on the DOM node as unknown handlers). `accessible` is native-only too.
  const touchHandlers: ViewProps = Platform.OS === "web"
    ? {
        onPointerDown: (e: PointerEvent) => onTouchAt(e.nativeEvent.offsetX),
        onPointerMove: (e: PointerEvent) => (e.nativeEvent.buttons ?? 1) > 0 && onTouchAt(e.nativeEvent.offsetX),
        onPointerUp: () => interactive && setActive(null),
        onPointerLeave: () => interactive && setActive(null),
      }
    : {
        accessible: refLabels.length > 0,
        onStartShouldSetResponder: () => !!interactive,
        onMoveShouldSetResponder: () => !!interactive,
        onResponderGrant: (e: GestureResponderEvent) => onTouchAt(e.nativeEvent.locationX),
        onResponderMove: (e: GestureResponderEvent) => onTouchAt(e.nativeEvent.locationX),
        onResponderRelease: () => interactive && setActive(null),
        onResponderTerminate: () => interactive && setActive(null),
      };

  // Active-point callout data
  const callout = active != null
    ? {
        i: active,
        label: labels?.[active] ? (String(labels[active]).match(/^\d{4}-\d{2}-\d{2}/) ? chartDateLabel(String(labels[active])) : String(labels[active])) : "",
        rows: series
          .map((s) => ({ color: s.color, v: s.values[active], fmt: s.axis === "right" ? fmtR : fmtL, label: s.label }))
          .filter((r) => r.v != null && isFinite(Number(r.v))),
        leftPct: fracAt(active) * 100,
      }
    : null;

  return (
    <View>
      <View className="flex-row">
        {/* left axis labels */}
        <View className="w-9 justify-between" style={{ height, paddingVertical: padTop }}>
          {Array.from({ length: Math.max(2, yTicks ?? 2) }, (_: unknown, i: number) => {
            const t = i / (Math.max(2, yTicks ?? 2) - 1); // 0 = top of the axis
            const v = invertY ? loL + (hiL - loL) * t : hiL - (hiL - loL) * t;
            return <Text key={`yt-${i}`} variant="micro" className="text-text-muted tabular-nums">{fmtL(v)}</Text>;
          })}
        </View>

        <View
          className="flex-1"
          onLayout={onLayout}
          accessibilityLabel={refLabels.length ? `reference lines: ${refLabels.join(", ")}` : undefined}
          {...touchHandlers}
        >
          <Svg width="100%" height={height} viewBox={`0 0 ${VBW} ${height}`}>
            {/* reference bands (drawn under everything) */}
            {refAreas?.map((a, ai) => {
              const lo = Math.max(loL, Math.min(a.y1, a.y2));
              const hi = Math.min(hiL, Math.max(a.y1, a.y2));
              if (hi <= loL || lo >= hiL || hi <= lo) return null;
              const yTop = yAtL(hi);
              return <Rect key={`ra-${ai}`} x={0} y={yTop} width={VBW} height={Math.max(0, yAtL(lo) - yTop)} fill={a.color} fillOpacity={a.opacity ?? 0.12} />;
            })}
            {xBands?.map((b, bi) => {
              const x0 = xAt(Math.max(0, Math.min(n - 1, b.i0))); const x1 = xAt(Math.max(0, Math.min(n - 1, b.i1)));
              return x1 > x0 ? <Rect key={`xb-${bi}`} x={x0} y={padTop} width={x1 - x0} height={plotH} fill={b.color} fillOpacity={b.opacity ?? 0.22} /> : null;
            })}
            {xLines?.map((l, li) => (
              <Line key={`xl-${li}`} x1={xAt(Math.max(0, Math.min(n - 1, l.i)))} y1={padTop} x2={xAt(Math.max(0, Math.min(n - 1, l.i)))} y2={padTop + plotH} stroke={l.color ?? "#ffffff"} strokeWidth={1} strokeOpacity={l.dashed ? 0.35 : 0.6} strokeDasharray={l.dashed ? "3 3" : undefined} />
            ))}
            {bands?.map((bd, bi) => {
              const sa = series[bd.a]; const sb = series[bd.b];
              if (!sa || !sb) return null;
              const fwd: string[] = []; const back: string[] = [];
              sa.values.forEach((v, i) => { const w = sb.values[i]; if (v != null && isFinite(v) && w != null && isFinite(w)) { fwd.push(`${xAt(i)},${yOf(sa, v)}`); back.push(`${xAt(i)},${yOf(sb, w)}`); } });
              return fwd.length >= 2 ? <Polygon key={`bd-${bi}`} points={[...fwd, ...back.reverse()].join(" ")} fill={bd.color} fillOpacity={bd.opacity ?? 0.18} /> : null;
            })}
            <Line x1={0} y1={yAtL(hiL)} x2={VBW} y2={yAtL(hiL)} stroke="#1e2f38" strokeWidth={1} />
            <Line x1={0} y1={yAtL(loL)} x2={VBW} y2={yAtL(loL)} stroke="#1e2f38" strokeWidth={1} />
            {refLine && refLine.y >= loL && refLine.y <= hiL ? (
              <Line x1={0} y1={yAtL(refLine.y)} x2={VBW} y2={yAtL(refLine.y)} stroke={refLine.color ?? "#3a5563"} strokeWidth={1} strokeDasharray="4 4" />
            ) : null}
            {refLines?.map((r, ri) =>
              r.y >= loL && r.y <= hiL ? (
                <Line key={`rl-${ri}`} x1={0} y1={yAtL(r.y)} x2={VBW} y2={yAtL(r.y)} stroke={r.color ?? "#3a5563"} strokeWidth={1} strokeDasharray={r.dashed === false ? undefined : "4 4"} />
              ) : null,
            )}
            {/* reference-line labels (web parity: "10K goal", "avg 52", "180 spm" …) */}
            {(() => {
              // Labels sit above their line (below it when it hugs the top edge), on the right,
              // or on the left on dual-axis charts; neighbours closer than a text line alternate
              // sides so "1.3" and "1.5 high" never overprint (soma#756).
              const labelled = [...(refLine ? [refLine] : []), ...(refLines ?? [])]
                .filter((r) => r.label && r.y >= loL && r.y <= hiL)
                .sort((a, b) => yAtL(a.y) - yAtL(b.y));
              const placed: { r: (typeof labelled)[number]; ly: number; atRight: boolean }[] = [];
              let lastY = -100; let lastRight = rightS.length !== 0;
              for (const r of labelled) {
                const ly = yAtL(r.y);
                let atRight = rightS.length === 0;
                if (Math.abs(ly - lastY) < 11) atRight = !lastRight;
                lastY = ly; lastRight = atRight;
                placed.push({ r, ly, atRight });
              }
              return placed.map(({ r, ly, atRight }, ri) => {
              const ty = ly < 14 ? ly + 10 : ly - 3;
              const tw = r.label!.length * 4.4 + 4;
              return (
                <Fragment key={`rt-${ri}`}>
                  <Rect x={atRight ? VBW - 2 - tw : 2} y={ty - 8} width={tw} height={10} rx={2} fill="#0c1519" fillOpacity={0.8} />
                  <SvgText x={atRight ? VBW - 4 : 4} y={ty} fontSize={8} fill={r.color ?? "#3a5563"} textAnchor={atRight ? "end" : "start"} opacity={0.95}>{r.label}</SvgText>
                </Fragment>
              );
              });
            })()}
            {series.map((s, si) => {
              if (s.mode === "bars") {
                const bw = n > 1 ? Math.max(1.5, (VBW / (n - 1)) * 0.7) : 8;
                const floorY = padTop + plotH;
                // Stacked: this series starts where the earlier series of the same stack ended.
                const base: number[] = [];
                if (s.stack) for (let k = 0; k < si; k++) { const o = series[k]; if (o.mode === "bars" && o.stack === s.stack) o.values.forEach((v, i) => { base[i] = (base[i] ?? 0) + (v != null && isFinite(v) ? v : 0); }); }
                return s.values.map((v, i) => {
                  if (v == null || !isFinite(v) || v <= 0) return null;
                  const b = base[i] ?? 0; const yTop = yOf(s, b + v);
                  const bottom = s.stack ? yOf(s, b) : floorY;
                  return <Rect key={`${si}-${i}`} x={xAt(i) - bw / 2} y={Math.min(yTop, bottom)} width={bw} height={Math.max(0.5, Math.abs(bottom - yTop))} fill={s.color} fillOpacity={s.opacities?.[i] ?? 0.85} rx={s.stack ? 0 : 1} />;
                });
              }
              if (s.mode === "dots") {
                return s.values.map((v, i) =>
                  v == null || !isFinite(v) ? null : (
                    <Circle key={`${si}-${i}`} cx={xAt(i)} cy={yOf(s, v)} r={s.sizes?.[i] != null ? Math.max(1.4, Number(s.sizes[i])) : 2.6} fill={s.hollow ? "#0c1519" : s.color} stroke={s.hollow ? s.color : undefined} strokeWidth={s.hollow ? 1.4 : 0} fillOpacity={s.hollow ? 1 : s.sizes ? 0.55 : 1} />
                  ),
                );
              }
              const segs: string[] = [];
              let cur: string[] = [];
              s.values.forEach((v, i) => {
                if (v == null || !isFinite(v)) { if (cur.length) { segs.push(cur.join(" ")); cur = []; } }
                else cur.push(`${xAt(i)},${yOf(s, v)}`);
              });
              if (cur.length) segs.push(cur.join(" "));
              const floor = padTop + plotH;
              // A point with no drawable neighbour would vanish from a polyline; draw it as a dot
              // so a one-day window still shows its value (soma#782).
              const lone = s.values.map((v, i) => {
                if (v == null || !isFinite(v)) return null;
                const prev = s.values[i - 1], next = s.values[i + 1];
                const hasPrev = prev != null && isFinite(prev), hasNext = next != null && isFinite(next);
                return !hasPrev && !hasNext ? <Circle key={`${si}-lone-${i}`} cx={xAt(i)} cy={yOf(s, v)} r={2.6} fill={s.color} /> : null;
              });
              if (!segs.some((p) => p.includes(" "))) return lone;
              return [...lone, ...segs.map((pts, gi) => {
                const first = pts.split(" ")[0]?.split(",")[0]; const last = pts.split(" ").at(-1)?.split(",")[0];
                return (
                  <Fragment key={`${si}-${gi}`}>
                    {s.area && first != null && last != null ? <Polygon points={`${first},${floor} ${pts} ${last},${floor}`} fill={s.color} fillOpacity={0.14} /> : null}
                    <Polyline points={pts} fill="none" stroke={s.color} strokeWidth={s.width ?? 2} strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
                  </Fragment>
                );
              })];
            })}
            {/* interactive cursor */}
            {callout != null ? (
              <>
                <Line x1={xAt(callout.i)} y1={0} x2={xAt(callout.i)} y2={height} stroke="#77c8d1" strokeWidth={1} strokeDasharray="2 3" />
                {series.map((s, si) => {
                  const v = s.values[callout.i];
                  return v == null || !isFinite(Number(v)) ? null : (
                    <Circle key={`ac-${si}`} cx={xAt(callout.i)} cy={yOf(s, Number(v))} r={3.2} fill={s.color} stroke="#0c1519" strokeWidth={1} />
                  );
                })}
              </>
            ) : null}
          </Svg>

          {/* right axis labels */}
          {rightS.length ? (
            <View className="absolute right-0 top-0 items-end justify-between" style={{ height, paddingVertical: padTop, pointerEvents: "none" }}>
              <Text variant="micro" className="text-text-muted tabular-nums">{fmtR(hiR)}</Text>
              <Text variant="micro" className="text-text-muted tabular-nums">{fmtR(loR)}</Text>
            </View>
          ) : null}

          {/* interactive callout box */}
          {callout != null ? (
            <View className="absolute top-0 rounded-md px-2 py-1" style={{ left: `${Math.max(0, Math.min(70, callout.leftPct - 15))}%`, backgroundColor: "#152028", borderWidth: 1, borderColor: "#2a3a48", pointerEvents: "none" }}>
              {callout.label ? <Text variant="micro" className="text-text-muted">{callout.label}</Text> : null}
              {callout.rows.map((r, ri) => (
                <View key={ri} className="flex-row items-center gap-1">
                  <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: r.color }} />
                  <Text variant="micro" className="tabular-nums text-text">{r.fmt(Number(r.v))}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* x tick labels */}
          {tickIdx.length ? (
            tickCount <= 2 ? (
              <View className="flex-row justify-between">
                <Text variant="micro" className="text-text-muted">{labels![0]}</Text>
                <Text variant="micro" className="text-text-muted">{labels![labels!.length - 1]}</Text>
              </View>
            ) : (
              <View style={{ height: 14 }}>
                {tickIdx.map((idx, k) => (
                  <Text key={k} variant="micro" className="text-text-muted absolute" style={{ left: `${Math.max(0, Math.min(92, fracAt(idx) * 100 - 3))}%` }}>
                    {labels![idx] ? (String(labels![idx]).match(/^\d{4}-\d{2}-\d{2}/) ? chartDateLabel(String(labels![idx])) : String(labels![idx])) : ""}
                  </Text>
                ))}
              </View>
            )
          ) : null}
        </View>
      </View>
      {interactive && active == null ? (
        <Text variant="micro" className="text-text-muted mt-0.5 text-center" style={{ opacity: 0.6 }}>tap the chart to read values</Text>
      ) : null}
    </View>
  );
}

/** A colored-line + label legend row for a chart. */
export function ChartLegend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <View className="flex-row flex-wrap gap-x-3 gap-y-1">
      {items.map((it) => (
        <View key={it.label} className="flex-row items-center gap-1.5">
          <View style={{ width: 12, height: 0, borderTopWidth: 2, borderColor: it.color, borderStyle: it.dashed ? "dashed" : "solid" }} />
          <Text variant="micro" className="text-text-muted">{it.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Wraps a chart card with a maximize affordance that opens the same chart,
 *  taller + interactive, in a Modal (web's ExpandableChartCard). Pass the inline
 *  chart as children and either the LineChart props to render big, or
 *  `renderExpanded` for bespoke bar/SVG charts (soma#756). */
export function ExpandableChart({
  title,
  children,
  chart,
  renderExpanded,
  testID,
}: {
  title: string;
  children: ReactNode;
  chart?: LineChartProps;
  renderExpanded?: () => ReactNode;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = testID ?? `expand-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  return (
    <View>
      <View className="flex-row items-center justify-between">
        <Text variant="eyebrow">{title}</Text>
        <Pressable onPress={() => setOpen(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Expand ${title}`} testID={id}>
          <Text variant="micro" className="text-teal">⤢ expand</Text>
        </Pressable>
      </View>
      {children}
      <Modal visible={open} onClose={() => setOpen(false)} title={title}>
        <View className="gap-2" testID="expanded-chart">
          {renderExpanded ? renderExpanded() : chart ? <LineChart {...chart} height={300} interactive xTicks={chart.xTicks ?? 4} /> : null}
          <Text variant="micro" className="text-text-muted text-center">{title} · expanded</Text>
        </View>
      </Modal>
    </View>
  );
}
