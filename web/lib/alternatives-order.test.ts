import { describe, it, expect } from "vitest";
import { alternativesOrder, availableAlternatives, newSeed } from "./alternatives-order";

/** Four artists with three songs each. */
const POOL = ["a", "b", "c", "d"].flatMap((artist) =>
  [1, 2, 3].map((n) => ({ track_id: `${artist}${n}`, artist_id: artist, artist_name: artist.toUpperCase() })),
);
const ids = (songs: { track_id: string }[]) => songs.map((s) => s.track_id);

describe("alternativesOrder", () => {
  it("gives the same order for the same pool and seed", () => {
    expect(ids(alternativesOrder(POOL, 42))).toEqual(ids(alternativesOrder(POOL, 42)));
  });

  it("does not depend on the order the query returned the songs in", () => {
    const reversed = [...POOL].reverse();
    expect(ids(alternativesOrder(reversed, 7))).toEqual(ids(alternativesOrder(POOL, 7)));
  });

  it("gives another order for another seed", () => {
    expect(ids(alternativesOrder(POOL, 1))).not.toEqual(ids(alternativesOrder(POOL, 2)));
  });

  it("keeps every song once", () => {
    expect(ids(alternativesOrder(POOL, 3)).sort()).toEqual(ids(POOL).sort());
  });

  it("never puts two songs by one artist next to each other when the pool allows it", () => {
    for (const seed of [1, 2, 3, 99, 123456]) {
      const order = alternativesOrder(POOL, seed);
      for (let i = 1; i < order.length; i++) expect(order[i].artist_id).not.toBe(order[i - 1].artist_id);
    }
  });

  it("does not change the pool it was given", () => {
    const copy = ids(POOL);
    alternativesOrder(POOL, 5);
    expect(ids(POOL)).toEqual(copy);
  });
});

describe("availableAlternatives", () => {
  it("drops a placed or skipped song and leaves the others where they were", () => {
    const order = alternativesOrder(POOL, 11);
    const placed = new Set([order[2].track_id]);
    const skipped = new Set([order[5].track_id]);
    const expected = order.filter((_, i) => i !== 2 && i !== 5);
    expect(ids(availableAlternatives(order, placed, skipped))).toEqual(ids(expected));
  });

  it("keeps the order when nothing is placed or skipped", () => {
    const order = alternativesOrder(POOL, 11);
    expect(availableAlternatives(order, new Set(), new Set())).toEqual(order);
  });
});

describe("newSeed", () => {
  it("is a whole number the generator takes", () => {
    const s = newSeed();
    expect(Number.isInteger(s)).toBe(true);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(2 ** 32);
  });
});
