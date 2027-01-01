"use client";
import { memo, useMemo } from "react";
import { at, bare, ground, rows, rowsOf, tempos, TALL, WIDE, type Oval, type Stand } from "@/lib/stadium/track";

interface Props {
  stands: Stand[];
  /** The number in the middle, and the words under it. */
  middle?: { big: string; small: string };
  /** What a screen reader says about the whole picture. */
  label: string;
  onPick?: (key: string) => void;
}

const SONGS = ["var(--song-1)", "var(--song-2)", "var(--song-3)"];

function Drawing({ o, stands, middle, label, onPick }: Props & { o: Oval }) {
  const drawn = useMemo(
    () => ({
      stands: stands.map((s) => ({ key: s.key, rows: rows(o, s).join(""), ground: ground(o, s) })),
      empty: bare(stands).map((b) => rows(o, { ...b, bpm: null }).join("")),
      tempos: tempos(o, stands),
    }),
    [o, stands],
  );
  const tall = o.upright;
  const first = stands.some((s) => s.state === "mark") ? stands.findIndex((s) => s.state === "mark") : 0;
  const start = [at(o, 0, -4), at(o, 0, 4 * o.row)];

  function onKeyDown(e: React.KeyboardEvent<SVGGElement>, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step) {
      const to = (i + step + stands.length) % stands.length;
      (e.currentTarget.parentElement?.querySelector(`[data-i="${to}"]`) as SVGGElement | null)?.focus();
      onPick?.(stands[to].key);
    } else if (e.key === "Enter" || e.key === " ") {
      onPick?.(stands[i].key);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <svg className={`st-track ${tall ? "st-tall" : "st-wide"}`} viewBox={`0 0 ${o.width} ${o.height}`} role={onPick ? "group" : "img"} aria-label={label}>
      {drawn.empty.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--ink)" strokeOpacity={0.35} strokeWidth={tall ? 1 : 1.5} />
      ))}
      <g>
        {stands.map((s, i) => (
          <g
            key={s.key}
            data-i={i}
            data-state={s.state}
            className={s.waiting ? "st-waits" : undefined}
            {...(onPick && { role: "button", tabIndex: i === first ? 0 : -1, "aria-label": s.name, "aria-pressed": s.state === "mark", onClick: () => onPick(s.key), onKeyDown: (e: React.KeyboardEvent<SVGGElement>) => onKeyDown(e, i) })}
          >
            {onPick && <path className="st-ground" d={drawn.stands[i].ground} fill="transparent" />}
            <path
              d={drawn.stands[i].rows}
              strokeLinejoin="round"
              {...(s.state === "open" ? { fill: "none", stroke: "var(--open)", strokeWidth: tall ? 1.1 : 1.7 } : { fill: s.state === "mark" ? "var(--now)" : SONGS[i % 3] })}
            />
          </g>
        ))}
      </g>
      {stands.length > 0 && drawn.empty.length > 0 && <path d={`M${start[0].join()}L${start[1].join()}`} stroke="var(--ink)" strokeWidth={tall ? 3 : 4} />}
      <g fontSize={o.letters} fontWeight={700} textAnchor="middle" aria-hidden="true" pointerEvents="none">
        {drawn.tempos.map((t) => (
          <text key={t.key} x={t.x} y={t.y}>
            {t.text}
          </text>
        ))}
      </g>
      {middle && (
        <g textAnchor="middle" aria-hidden="true" pointerEvents="none">
          <text x={o.cx} y={o.cy + (tall ? 6 : 14)} fontSize={tall ? 57.6 : 91.8} fontWeight={650} letterSpacing="-0.05em">
            {middle.big}
          </text>
          <text x={o.cx} y={o.cy + (tall ? 30 : 48)} fontSize={tall ? 14 : 18}>
            {middle.small}
          </text>
        </g>
      )}
    </svg>
  );
}

/** A run as a stadium, upright on a phone and lying on a wide screen. The page shows one of the two. */
export const Track = memo(function Track(props: Props) {
  const label = props.middle ? `${props.label}. ${props.middle.big} ${props.middle.small}` : props.label;
  return (
    <>
      <Drawing {...props} label={label} o={TALL} />
      <Drawing {...props} label={label} o={WIDE} />
    </>
  );
});

/** A tempo as a small stand, for a line of text. */
export function Rows({ bpm }: { bpm: number | null }) {
  const n = rowsOf(bpm);
  return (
    <svg width="20" height="27" viewBox="0 0 20 27" aria-hidden="true" className="shrink-0">
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x="0" y={25 - i * 2.05} width="20" height="1.4" fill="var(--song-2)" />
      ))}
    </svg>
  );
}

