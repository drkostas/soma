/**
 * The geometry of the stadium, a running track seen from above.
 *
 * One lap is the whole run. It starts in the middle of a straight and goes round clockwise, and every
 * song is a stand beside the track, as long as the song and with more rows the faster it is. A place
 * on the lap is a number from 0 (the start) to 1 (the end).
 */

export interface Oval {
  name: "tall" | "wide";
  width: number;
  height: number;
  cx: number;
  cy: number;
  /** The radius of the two bends along the inner line, and the length of the two straights. */
  r: number;
  l: number;
  /** Upright on a phone, lying on a wide screen. */
  upright: boolean;
  /** One row with the space after it, and that space alone. */
  row: number;
  gap: number;
  /** The space between two stands. */
  between: number;
  /** How far inside the inner line the tempos stand, and the size of their letters. */
  inset: number;
  letters: number;
}

/** A phone. The numbers are those of the drawing, which is 390 wide. */
export const TALL: Oval = { name: "tall", width: 390, height: 486, cx: 195, cy: 243, r: 78, l: 130, upright: true, row: 7.6, gap: 1.8, between: 3, inset: 13, letters: 12 };
/** A wide screen. */
export const WIDE: Oval = { name: "wide", width: 906, height: 536, cx: 453, cy: 268, r: 112, l: 370, upright: false, row: 12, gap: 3, between: 4, inset: 19, letters: 17 };

/** The fastest songs reach the edge of the picture. */
export const MOST_ROWS = 13;

/** How many rows a tempo has. Six beats are one row, and a song without a known tempo still has one. */
export function rowsOf(bpm: number | null | undefined): number {
  if (!bpm || !Number.isFinite(bpm)) return 1;
  return Math.max(1, Math.min(MOST_ROWS, Math.round((bpm - 96) / 6)));
}

/** The length of the inner line, once round. */
export const lap = (o: Oval): number => 2 * o.l + 2 * Math.PI * o.r;

const round = (n: number): number => Math.round(n * 100) / 100 + 0;
const point = ([x, y]: readonly [number, number]): string => `${round(x)},${round(y)}`;

/** The point at distance q along the inner line, pushed out by `out`. Zero is the middle of the first straight. */
export function at(o: Oval, q: number, out: number): [number, number] {
  const per = lap(o);
  const bend = Math.PI * o.r;
  const s = (((q + o.l / 2) % per) + per) % per;
  let u: number, v: number;
  if (s < o.l) {
    [u, v] = [o.l / 2 - s, o.r + out];
  } else if (s < o.l + bend) {
    const k = (s - o.l) / o.r + Math.PI / 2;
    [u, v] = [-o.l / 2 + (o.r + out) * Math.cos(k), (o.r + out) * Math.sin(k)];
  } else if (s < 2 * o.l + bend) {
    [u, v] = [-o.l / 2 + (s - o.l - bend), -o.r - out];
  } else {
    const k = (s - 2 * o.l - bend) / o.r - Math.PI / 2;
    [u, v] = [o.l / 2 + (o.r + out) * Math.cos(k), (o.r + out) * Math.sin(k)];
  }
  return o.upright ? [o.cx - v, o.cy + u] : [o.cx + u, o.cy + v];
}

/** Where the piece from a to b changes between a straight and a bend, with a and b themselves. */
function knots(o: Oval, a: number, b: number): number[] {
  const per = lap(o);
  const bend = Math.PI * o.r;
  const turns = [o.l / 2, o.l / 2 + bend, 1.5 * o.l + bend, 1.5 * o.l + 2 * bend];
  const between: number[] = [];
  for (let k = Math.floor(a / per); k * per < b; k++) between.push(...turns.map((t) => t + k * per));
  return [a, ...between.filter((t) => t > a + 0.001 && t < b - 0.001), b];
}

const onBend = (o: Oval, q: number): boolean => {
  const s = (((q + o.l / 2) % lap(o)) + lap(o)) % lap(o);
  const bend = Math.PI * o.r;
  return (s > o.l && s < o.l + bend) || s > 2 * o.l + bend;
};

/** One row of a stand, from distance a to b along the lap and from `inner` to `outer` beside it. */
export function rowPath(o: Oval, a: number, b: number, inner: number, outer: number): string {
  const k = knots(o, a, b);
  const line = (stops: number[], out: number, sweep: 0 | 1) =>
    stops
      .slice(1)
      .map((q, i) => (onBend(o, (q + stops[i]) / 2) ? `A${round(o.r + out)},${round(o.r + out)} 0 0 ${sweep} ` : "L") + point(at(o, q, out)))
      .join("");
  const back = [...k].reverse();
  return `M${point(at(o, a, inner))}${line(k, inner, 1)}L${point(at(o, b, outer))}${line(back, outer, 0)}Z`;
}

/** What a stand on the lap needs to be drawn. */
export interface Stand {
  key: string;
  from: number;
  to: number;
  /** The tempo that the feet follow, or null when nobody knows it. */
  bpm: number | null;
  /** Filled, drawn as an outline (still to come, or still without a song), or the one to look at. */
  state: "full" | "open" | "mark";
  /** What a screen reader says. */
  name: string;
  waiting?: boolean;
}

/** The stand as distances along the lap. Two stands have a space between them, and a very short one keeps most of its length. */
function ends(o: Oval, s: Pick<Stand, "from" | "to">): [number, number] {
  const a = s.from * lap(o);
  const b = s.to * lap(o);
  const space = Math.min(o.between, Math.max(0, b - a) * 0.4) / 2;
  return [a + space, b - space];
}

/** The rows of a stand, from the track outwards. */
export function rows(o: Oval, s: Pick<Stand, "from" | "to" | "bpm">): string[] {
  const [a, b] = ends(o, s);
  if (!(b > a)) return [];
  return Array.from({ length: rowsOf(s.bpm) }, (_, i) => rowPath(o, a, b, i * o.row, (i + 1) * o.row - o.gap));
}

/** The whole ground of a stand, for a finger or a pointer. */
export function ground(o: Oval, s: Pick<Stand, "from" | "to" | "bpm">): string {
  const [a, b] = ends(o, s);
  return b > a ? rowPath(o, a, b, -o.inset * 1.6, Math.max(4, rowsOf(s.bpm)) * o.row) : "";
}

/** A hundredth of a run is a few seconds, and looks like a mistake in the picture. */
const SMALL = 0.01;

/** The parts of the lap on which no stand is. They are drawn as an empty track. */
export function bare(stands: ReadonlyArray<Pick<Stand, "from" | "to">>): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let done = 0;
  for (const s of [...stands].sort((x, y) => x.from - y.from)) {
    if (s.from - done > SMALL) out.push({ from: done, to: s.from });
    done = Math.max(done, s.to);
  }
  if (1 - done > SMALL) out.push({ from: done, to: 1 });
  return out;
}

export interface Tempo {
  key: string;
  x: number;
  y: number;
  text: string;
}

/**
 * The tempos along the inside of the track. With many songs they do not all fit, so a tempo that
 * would stand on another one is left out. The marked stand always has its own.
 */
export function tempos(o: Oval, stands: ReadonlyArray<Stand>): Tempo[] {
  const placed: Tempo[] = [];
  const wide = o.letters * 2.15;
  const high = o.letters * 1.15;
  for (const s of [...stands.filter((x) => x.state === "mark"), ...stands.filter((x) => x.state !== "mark")]) {
    // An empty stand has no name, and its tempo is only the height that it is drawn with.
    if (!s.bpm || !s.name) continue;
    const middle = at(o, ((s.from + s.to) / 2) * lap(o), -o.inset);
    // Letters stand on their foot, so half of their height goes under the middle.
    const [x, y] = [round(middle[0]), round(middle[1] + o.letters / 3)];
    if (placed.some((p) => Math.abs(p.x - x) < wide && Math.abs(p.y - y) < high)) continue;
    placed.push({ key: s.key, x, y, text: String(Math.round(s.bpm)) });
  }
  return placed;
}

/** Twelve empty stands, for a page on which no run is chosen yet. */
export const EMPTY: Stand[] = Array.from({ length: 12 }, (_, i) => ({ key: `empty-${i}`, from: i / 12, to: (i + 1) / 12, bpm: 120, state: "open", name: "" }));
