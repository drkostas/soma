import { describe, expect, it } from "vitest";
import { at, bare, EMPTY, ground, lap, MOST_ROWS, rowPath, rows, rowsOf, TALL, tempos, WIDE, type Stand } from "./track";

const stand = (over: Partial<Stand>): Stand => ({ key: "a", from: 0, to: 1, bpm: 150, state: "full", name: "A song", ...over });
const many = (n: number): Stand[] => Array.from({ length: n }, (_, i) => stand({ key: `s${i}`, from: i / n, to: (i + 1) / n, bpm: 110 + ((i * 17) % 80) }));

/** Every point that a path names. An arc ends with its point, and its radius is no point. */
const pointsOf = (path: string): Array<[number, number]> =>
  path
    .replace(/A[\d.]+,[\d.]+ 0 0 [01] /g, "L")
    .replace(/[MZ]/g, "")
    .split("L")
    .filter(Boolean)
    .map((p) => p.split(",").map(Number) as [number, number]);

describe("how many rows a tempo has", () => {
  it("is one for every six beats, as in the drawing", () => expect([120, 122, 134, 144, 150, 158, 162, 168, 170].map(rowsOf)).toEqual([4, 4, 6, 8, 9, 10, 11, 12, 12]));
  it("is one for a slow song and for a song without a tempo", () => expect([40, 0, null, undefined, NaN].map(rowsOf)).toEqual([1, 1, 1, 1, 1]));
  it("stops at the edge of the picture", () => expect(rowsOf(240)).toBe(MOST_ROWS));
});

describe.each([TALL, WIDE])("the $name track", (o) => {
  it("is closed, so the end of the run is where it began", () => {
    const [a, b] = [at(o, 0, 0), at(o, lap(o), 0)];
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
  });
  it("has no jump between a straight and a bend", () => {
    for (const out of [0, 40]) {
      for (let q = 0; q < lap(o); q += 1) {
        const [a, b] = [at(o, q, out), at(o, q + 1, out)];
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1 + out / o.r + 0.01);
      }
    }
  });
  it("starts on a straight and goes round clockwise", () => {
    const [a, b] = [at(o, 0, 0), at(o, 10, 0)];
    expect(o.upright ? [b[0] - a[0], Math.sign(b[1] - a[1])] : [Math.sign(b[0] - a[0]), b[1] - a[1]]).toEqual(o.upright ? [0, -1] : [-1, 0]);
  });
  it("one song is the whole lap and turns through both bends on both sides of a row", () => {
    const all = rows(o, stand({}));
    expect(all).toHaveLength(9);
    for (const r of all) expect(r.match(/A/g)).toHaveLength(4);
  });
  it("the fastest songs all round stay inside the picture", () => {
    for (const s of many(24)) {
      for (const [x, y] of rows(o, { ...s, bpm: 200 }).flatMap(pointsOf)) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(o.width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(o.height);
      }
    }
  });
  it("every one of sixty songs is still drawn, and no number breaks", () => {
    for (const s of [...many(60), stand({ bpm: null }), stand({ from: 0.5, to: 0.501 })]) {
      const all = rows(o, s);
      expect(all.length).toBe(rowsOf(s.bpm));
      expect([...all, ground(o, s)].join(" ")).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
  it("a song of no length is not drawn", () => expect([rows(o, stand({ from: 0.3, to: 0.3 })), ground(o, stand({ from: 0.3, to: 0.3 }))]).toEqual([[], ""]));
  it("songs beside each other have a space between them", () => {
    const [a, b] = many(2).map((s) => pointsOf(rows(o, s)[0]));
    const gap = Math.min(...a.flatMap((p) => b.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
    expect(gap).toBeCloseTo(o.between, 1);
  });
  it("a row that is not a closed band would show, so each one ends on its first side", () => expect(rowPath(o, 0, 10, 0, 5)).toMatch(/^M[^M]+Z$/));

  describe("the tempos inside it", () => {
    it("of twelve songs are all there", () => expect(tempos(o, many(12))).toHaveLength(12));
    it("never stand on each other", () => {
      const all = tempos(o, many(60));
      expect(all.length).toBeGreaterThan(12);
      for (const a of all) for (const b of all) if (a !== b) expect(Math.abs(a.x - b.x) >= o.letters * 2.15 || Math.abs(a.y - b.y) >= o.letters * 1.14).toBe(true);
    });
    it("the song to look at always has its own", () => {
      const songs = many(60).map((s, i) => (i === 31 ? { ...s, state: "mark" as const } : s));
      expect(tempos(o, songs)[0].key).toBe("s31");
    });
    it("a song without a tempo has none", () => expect(tempos(o, [stand({ bpm: null })])).toEqual([]));
  });
});

describe("the empty track", () => {
  it("is the whole lap when there are no songs", () => expect(bare([])).toEqual([{ from: 0, to: 1 }]));
  it("is what the songs leave free, in the middle and at the end", () => {
    expect(bare([{ from: 0.5, to: 0.75 }, { from: 0, to: 0.25 }])).toEqual([{ from: 0.25, to: 0.5 }, { from: 0.75, to: 1 }]);
  });
  it("is nowhere in a full plan, and a few seconds are no gap", () => {
    expect(bare(many(7))).toEqual([]);
    expect(bare([{ from: 0, to: 0.5 }, { from: 0.505, to: 1 }])).toEqual([]);
  });
  it("before a run is chosen it is twelve equal stands", () => {
    expect(EMPTY).toHaveLength(12);
    expect(bare(EMPTY)).toEqual([]);
    expect(tempos(TALL, EMPTY)).toEqual([]);
  });
});
