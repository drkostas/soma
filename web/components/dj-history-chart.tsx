// web/components/dj-history-chart.tsx
"use client";
import { useEffect, useRef, useState } from "react";
import { timeStr } from "banister";
import { endOf } from "@/lib/stadium/run";

export interface PlayHistoryEntry {
  track_id: string;
  name: string;
  artist: string;
  track_bpm: number | null;
  target_bpm: number | null;
  started_at: number;    // Unix timestamp (actual for played/current, estimated for queued)
  duration_ms: number | null;
  image_url: string | null;
  status: "played" | "current" | "queued";
}

interface HrPoint { ts: number; hr: number; target_bpm: number | null; }

interface Props {
  hrHistory: HrPoint[];
  playHistory: PlayHistoryEntry[];
}

// Layout constants
const PX_PER_SEC = 1.8;         // pixels per second of timeline
const HR_HEIGHT = 150;           // px for HR chart area
const STRIP_HEIGHT = 80;         // px for song boxes
const YAXIS_W = 40;              // px for Y-axis label column
const TIMELINE_HEIGHT = HR_HEIGHT + STRIP_HEIGHT + 8; // total

function formatTime(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  return timeStr(ms / 1000);
}

// How far a song is from the tempo that the heart asked for. The nearer, the stronger its colour.
const FITS = [
  { within: 5, word: "on the tempo", back: "var(--song-1)", ink: "#021208" },
  { within: 15, word: "within 15", back: "color-mix(in srgb, var(--song-1) 45%, var(--floor))", ink: "var(--ink)" },
  { within: Infinity, word: "further away", back: "transparent", ink: "var(--ink)" },
] as const;
function fitOf(trackBpm: number | null, targetBpm: number | null) {
  const away = trackBpm && targetBpm ? Math.abs(trackBpm - targetBpm) : Infinity;
  return FITS.find(f => away < f.within) ?? FITS[2];
}

interface TooltipState {
  entry: PlayHistoryEntry;
  x: number;   // client X
  y: number;   // client Y
}

export default function DjHistoryChart({ hrHistory, playHistory }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [nowX, setNowX] = useState(0);

  // --- Time domain (computed before hooks so hooks are always called) ---
  const nowTs = Date.now() / 1000;

  const allTs: number[] = [
    ...hrHistory.map(p => p.ts),
    ...playHistory.map(e => e.started_at),
    ...playHistory
      .filter(e => e.duration_ms)
      .map(e => e.started_at + (e.duration_ms! / 1000)),
    nowTs + 120,
  ];

  const hasData = allTs.length > 1 && hrHistory.length >= 2;

  const timeMin = hasData ? Math.min(...allTs) : nowTs - 300;
  const timeMax = hasData ? Math.max(...allTs) : nowTs + 120;
  const timeRange = Math.max(timeMax - timeMin, 60);
  const totalWidth = Math.max(timeRange * PX_PER_SEC, 200);

  function timeToX(ts: number): number {
    return (ts - timeMin) * PX_PER_SEC;
  }

  // --- HR Y scale ---
  const allBpm = hrHistory.flatMap(p =>
    [p.hr, p.target_bpm].filter((v): v is number => typeof v === "number" && v > 0)
  );
  const yMin = allBpm.length > 0 ? Math.max(30, Math.min(...allBpm) - 10) : 60;
  const yMax = allBpm.length > 0 ? Math.min(220, Math.max(...allBpm) + 10) : 180;

  function hrToY(bpm: number): number {
    const pct = 1 - (bpm - yMin) / (yMax - yMin);
    return Math.max(0, Math.min(HR_HEIGHT - 2, pct * (HR_HEIGHT - 2) + 1));
  }

  const hrPoints = hrHistory
    .map(p => `${timeToX(p.ts).toFixed(1)},${hrToY(p.hr).toFixed(1)}`)
    .join(" ");

  const targetPoints = hrHistory
    .filter(p => p.target_bpm)
    .map(p => `${timeToX(p.ts).toFixed(1)},${hrToY(p.target_bpm!).toFixed(1)}`)
    .join(" ");

  const tickCount = 4;
  const yTicks: number[] = Array.from({ length: tickCount + 1 }, (_, i) =>
    Math.round(yMin + (i / tickCount) * (yMax - yMin))
  );

  const xTickCount = Math.min(6, Math.floor(totalWidth / 80));
  const xTicks: number[] = Array.from({ length: xTickCount + 1 }, (_, i) =>
    timeMin + (i / xTickCount) * timeRange
  );

  const open = (entry: PlayHistoryEntry) => window.open(`https://open.spotify.com/track/${entry.track_id}`, "_blank");

  // ALL hooks must be before any early return
  // Auto-scroll to bring "now" into view on mount + when data changes
  useEffect(() => {
    const x = timeToX(nowTs);
    setNowX(x);
    if (containerRef.current) {
      const el = containerRef.current;
      const target = x - el.clientWidth * 0.65;
      el.scrollLeft = Math.max(0, target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playHistory.length, hrHistory.length]);

  // Live "now" line ticks every second
  useEffect(() => {
    const id = setInterval(() => setNowX(timeToX(Date.now() / 1000)), 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeMin]);

  // Early return AFTER all hooks
  if (!hasData) {
    return (
      <p className="st-soft py-4">The line of your heart appears after a few minutes</p>
    );
  }

  return (
    <div style={{ position: "relative" }}>
      {/* Y-axis + scrollable content side by side */}
      <div style={{ display: "flex" }}>

        {/* Fixed Y-axis labels */}
        <div
          style={{
            width: YAXIS_W,
            height: TIMELINE_HEIGHT,
            flexShrink: 0,
            position: "relative",
          }}
        >
          {yTicks.map(bpm => (
            <div
              key={bpm}
              style={{
                position: "absolute",
                right: 8,
                top: Math.max(0, hrToY(bpm) - 7),
                fontSize: 13,
                lineHeight: 1,
                color: "var(--soft)",
                userSelect: "none",
              }}
            >
              {bpm}
            </div>
          ))}
        </div>

        {/* Scrollable timeline */}
        <div
          ref={containerRef}
          style={{
            overflowX: "auto",
            overflowY: "hidden",
            flex: 1,
            height: TIMELINE_HEIGHT,
          }}
        >
          <div style={{ width: totalWidth, height: TIMELINE_HEIGHT, position: "relative" }}>

            {/* HR chart SVG */}
            <svg
              style={{ position: "absolute", top: 0, left: 0 }}
              width={totalWidth}
              height={HR_HEIGHT}
            >
              {/* HR zone background bands */}
              {([[100, 0.02], [120, 0.04], [140, 0.06], [155, 0.08], [170, 0.1]] as const).map(([lo, tint], i, all) => {
                const cLo = Math.max(lo, yMin);
                const cHi = Math.min(all[i + 1]?.[0] ?? 190, yMax);
                if (cLo >= cHi) return null;
                const rY = hrToY(cHi);
                return <rect key={lo} x={0} width={totalWidth} y={rY} height={hrToY(cLo) - rY} fill="var(--ink)" opacity={tint} />;
              })}

              {/* Grid lines */}
              {yTicks.map(bpm => (
                <line
                  key={bpm}
                  x1={0}
                  x2={totalWidth}
                  y1={hrToY(bpm)}
                  y2={hrToY(bpm)}
                  stroke="var(--rule)"
                />
              ))}

              {/* Target BPM dashed line */}
              {targetPoints && (
                <polyline
                  points={targetPoints}
                  fill="none"
                  stroke="var(--open)"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                />
              )}

              {/* HR line */}
              {hrPoints && (
                <polyline
                  points={hrPoints}
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                />
              )}

              {/* Song transition vertical markers */}
              {playHistory.filter(e => e.status !== "queued").map(e => (
                <line
                  key={e.track_id + e.started_at}
                  x1={timeToX(e.started_at)}
                  x2={timeToX(e.started_at)}
                  y1={0}
                  y2={HR_HEIGHT}
                  stroke="var(--rule)"
                  strokeWidth={1}
                />
              ))}
            </svg>

            {/* X-axis time labels */}
            <div style={{ position: "absolute", top: HR_HEIGHT, left: 0, width: totalWidth, height: 24 }}>
              {xTicks.map((ts, i) => (
                <div
                  key={ts}
                  style={{
                    position: "absolute",
                    left: timeToX(ts),
                    transform: i === 0 ? undefined : i === xTicks.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
                    top: 4,
                    fontSize: 13,
                    lineHeight: 1,
                    color: "var(--soft)",
                    whiteSpace: "nowrap",
                    userSelect: "none",
                  }}
                >
                  {formatTime(ts)}
                </div>
              ))}
            </div>

            {/* Song strip */}
            <div
              style={{
                position: "absolute",
                top: HR_HEIGHT + 24,
                left: 0,
                width: totalWidth,
                height: STRIP_HEIGHT - 24,
                overflow: "visible",
              }}
            >
              {playHistory.map((entry, i) => {
                // A skipped song ends where the next one begins
                const songEnd = endOf(playHistory, i);
                const x = timeToX(entry.started_at);
                const w = Math.max(2, timeToX(songEnd) - x);
                const isQueued = entry.status === "queued";
                const isCurrent = entry.status === "current";
                const fit = isCurrent ? { back: "var(--now)", ink: "var(--now-ink)" } : isQueued ? FITS[2] : fitOf(entry.track_bpm, entry.target_bpm);

                return (
                  <div
                    key={entry.track_id + entry.started_at}
                    role={isQueued ? undefined : "link"}
                    tabIndex={isQueued ? undefined : 0}
                    aria-label={isQueued ? undefined : `Open ${entry.name} in Spotify`}
                    style={{
                      position: "absolute",
                      left: x,
                      width: Math.max(2, w - 2),
                      top: 0,
                      height: STRIP_HEIGHT - 24,
                      background: fit.back,
                      color: fit.ink,
                      border: fit.back === "transparent" ? "1.5px solid var(--open)" : undefined,
                      overflow: "hidden",
                      cursor: isQueued ? "default" : "pointer",
                      display: "flex",
                      alignItems: "stretch",
                      boxSizing: "border-box",
                    }}
                    onClick={() => { if (!isQueued) open(entry); }}
                    onKeyDown={(e) => { if (!isQueued && e.key === "Enter") open(entry); }}
                    onMouseEnter={(e) =>
                      setTooltip({ entry, x: e.clientX, y: e.clientY })
                    }
                    onMouseMove={(e) =>
                      setTooltip(t => t ? { ...t, x: e.clientX, y: e.clientY } : null)
                    }
                    onMouseLeave={() => setTooltip(null)}
                  >
                    {/* Album art thumbnail */}
                    {entry.image_url && w > 150 && (
                      // eslint-disable-next-line @next/next/no-img-element -- album art from Spotify's CDN, sized by the chart's own geometry; next/image would need a remote pattern per CDN host and cannot take these pixel sizes
                      <img
                        src={entry.image_url}
                        alt=""
                        style={{
                          width: STRIP_HEIGHT - 24,
                          height: STRIP_HEIGHT - 24,
                          objectFit: "cover",
                          flexShrink: 0,
                        }}
                      />
                    )}
                    {/* The words that fit into the width of the song */}
                    {w > 40 && (
                      <div style={{ minWidth: 0, flex: 1, padding: "7px 8px", lineHeight: 1.3, whiteSpace: "nowrap" }}>
                        <div style={{ fontSize: 15, fontWeight: 700 }}>
                          {entry.track_bpm ?? "–"}
                          {isQueued && w > 80 && <span style={{ fontWeight: 400 }}> next</span>}
                        </div>
                        {w > 80 && <div style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis" }}>{entry.name}</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* "Now" vertical line */}
            <div
              style={{
                position: "absolute",
                left: nowX,
                top: 0,
                width: 2,
                height: TIMELINE_HEIGHT,
                background: "var(--now)",
                pointerEvents: "none",
              }}
            />
          </div>
        </div>
      </div>

      <ul className="st-small mt-3 flex flex-wrap gap-x-6 gap-y-1.5" aria-label="What the colours mean">
        <li className="flex items-center gap-2"><span className="w-5 border-t-[2.5px]" style={{ borderColor: "var(--ink)" }} />your heart</li>
        <li className="flex items-center gap-2"><span className="w-5 border-t-2 border-dashed" style={{ borderColor: "var(--open)" }} />wanted tempo</li>
        {FITS.map(f => (
          <li key={f.word} className="flex items-center gap-2">
            <span className="h-3.5 w-3.5" style={{ background: f.back, border: f.back === "transparent" ? "1.5px solid var(--open)" : undefined }} />
            {f.word}
          </li>
        ))}
      </ul>

      {/* Hover tooltip (fixed, portal-like) */}
      {tooltip && (
        <SongTooltip entry={tooltip.entry} clientX={tooltip.x} clientY={tooltip.y} />
      )}
    </div>
  );
}

function SongTooltip({
  entry,
  clientX,
  clientY,
}: {
  entry: PlayHistoryEntry;
  clientX: number;
  clientY: number;
}) {
  const dev = entry.track_bpm && entry.target_bpm ? entry.track_bpm - entry.target_bpm : null;
  const lines: Array<[string, React.ReactNode]> = [];
  if (entry.track_bpm) lines.push(["Its tempo", entry.track_bpm]);
  if (entry.target_bpm) lines.push(["Wanted", `${entry.target_bpm}${dev ? ` (${Math.abs(dev)} ${dev > 0 ? "faster" : "slower"})` : ""}`]);
  if (entry.duration_ms) lines.push(["Length", formatDuration(entry.duration_ms)]);
  lines.push([entry.status === "queued" ? "Starts about" : "Started", formatTime(entry.started_at)]);
  // At the right edge of the window the box stands on the other side of the pointer.
  const left = clientX + 260 > window.innerWidth ? Math.max(8, clientX - 252) : clientX + 12;

  return (
    <div className="st-small pointer-events-none fixed z-50 w-60 overflow-hidden rounded-xl border" style={{ left, top: clientY + 16, background: "var(--floor-2)", borderColor: "var(--rule)" }}>
      {entry.image_url && (
        // eslint-disable-next-line @next/next/no-img-element -- album art from Spotify's CDN in a hover card; see the note on the strip thumbnail above
        <img src={entry.image_url} alt="" className="block h-[120px] w-full object-cover" />
      )}
      <div className="p-3">
        <div className="font-semibold">{entry.name}</div>
        <div className="st-soft mb-2">{entry.artist}</div>
        {lines.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-3"><span>{name}</span><span className="font-semibold">{value}</span></div>
        ))}
      </div>
    </div>
  );
}
