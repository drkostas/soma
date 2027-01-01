import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "app/playlist/stadium.css"), "utf8");
const block = (start: string) => Object.fromEntries([...css.slice(css.indexOf(start)).split("}")[0].matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
const violet = block(".stadium,\n.stadium-sheet {");
const red = { ...violet, ...block('.stadium[data-pair="red"],') };

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

describe.each([["violet and lime", violet], ["red and yellow", red]])("the pair %s", (_, c) => {
  it("can be read on the ground, on the floor and in a field", () => {
    for (const ink of ["ink", "soft", "alarm", "now"]) for (const back of ["ground", "floor", "floor-2"]) expect(contrast(c[ink], c[back]), `${ink} on ${back}`).toBeGreaterThanOrEqual(4.5);
  });
  it("has readable words on its bright button", () => expect(contrast(c["now-ink"], c.now)).toBeGreaterThan(7));
  it("has songs that stand out from the ground", () => {
    for (const song of ["song-1", "song-2", "song-3", "open", "now"]) expect(contrast(c[song], c.ground), song).toBeGreaterThanOrEqual(3);
  });
});

it("the two pairs differ in every colour of a song", () => {
  for (const name of ["song-1", "song-2", "song-3", "open", "now"]) expect(red[name]).not.toBe(violet[name]);
});

it("no rule of the music pages can reach another page", () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g)!.map((r) => r.trim());
  const ours = /^(@media|@keyframes|to$|\.stadium|\.st-|main:has\(> \.stadium\)|body:has\(\.stadium|:is\(\.st)/;
  expect(rules.flatMap((r) => (r.startsWith("@") || r.startsWith(":is") ? [r] : r.split(/,\s*/))).filter((r) => !ours.test(r))).toEqual([]);
});
