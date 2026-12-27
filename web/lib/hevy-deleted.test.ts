/**
 * Workouts deleted in Hevy, against an in-memory hevy_raw_data, training_load and app_cache.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import type { HevyClient } from "hevy2garmin";
import type { QueryFn } from "./db";
import type { HevyWorkout } from "./hevy-types";
import { compareIsDue, compareWithHevy, readWholeList } from "./hevy-deleted";

const NOW = new Date("2026-05-02T10:00:00Z");
const w = (id: string): HevyWorkout => ({ id, title: id, updated_at: "t1" }) as HevyWorkout;

/** `list` is what Hevy's list holds, `alive` what it answers for by id. */
function hevy(list: string[], opts: { count?: number[]; failPage?: number; alive?: string[]; pageSize?: number } = {}) {
  const size = opts.pageSize ?? 2;
  const counts = [...(opts.count ?? [])];
  const pages = Math.max(1, Math.ceil(list.length / size));
  return {
    getWorkoutCount: vi.fn(async () => counts.shift() ?? list.length),
    getWorkouts: vi.fn(async (page: number) => {
      if (page === opts.failPage) throw new Error(`Hevy GET /workouts → 500`);
      return { workouts: list.slice((page - 1) * size, page * size).map(w), page_count: pages };
    }),
    getWorkout: vi.fn(async (id: string) => ((opts.alive ?? list).includes(id) ? w(id) : null)),
  };
}
type Fake = ReturnType<typeof hevy>;
const asClient = (f: Fake) => f as unknown as HevyClient;

function store(ids: string[]) {
  const label = new Map(ids.map((id) => [id, "workout"]));
  const loads = new Set(ids);
  let state: string | null = null;
  const sql = (async (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    const id = String(vals[0]);
    if (text.startsWith("SELECT hevy_id FROM hevy_raw_data WHERE endpoint_name = 'workout'")) {
      return [...label].filter(([, l]) => l === "workout").map(([hevy_id]) => ({ hevy_id }));
    }
    if (text.startsWith("SELECT value FROM app_cache")) return state ? [{ value: JSON.parse(state) }] : [];
    if (text.startsWith("INSERT INTO app_cache")) { state = String(vals[1]); return []; }
    if (text.startsWith("WITH hidden AS")) {
      if (label.get(id) !== "workout") return [{ hidden: 0, loads: 0 }];
      label.set(id, "workout_deleted");
      return [{ hidden: 1, loads: loads.delete(id) ? 1 : 0 }];
    }
    if (text.startsWith("UPDATE hevy_raw_data SET endpoint_name = 'workout'")) {
      if (label.get(id) === "workout_deleted") label.set(id, "workout");
      return [];
    }
    if (text.startsWith("INSERT INTO hevy_raw_data")) { label.set(id, "workout"); return []; }
    throw new Error(`unexpected query: ${text}`);
  }) as unknown as QueryFn;
  return { sql, label, loads, state: () => (state ? JSON.parse(state) : null) };
}

const run = (f: Fake, db: ReturnType<typeof store>, count: number, now = NOW) => compareWithHevy(asClient(f), db.sql, count, now);

describe("compareWithHevy", () => {
  it("hides a workout deleted in Hevy, keeps its row and drops its load", async () => {
    const db = store(["a", "b", "c"]);
    const r = await run(hevy(["a", "c"]), db, 2);
    expect(r).toMatchObject({ ran: true, hidden: 1, fetched: 0 });
    expect(db.label.get("b")).toBe("workout_deleted");
    expect([...db.loads]).toEqual(["a", "c"]);
  });

  it("sees one deleted and one added in the same hour, though the counts agree", async () => {
    const db = store(["a", "b", "c"]);
    const r = await run(hevy(["a", "c", "new"]), db, 3);
    expect(r).toMatchObject({ hidden: 1, fetched: 1 });
    expect(db.label.get("b")).toBe("workout_deleted");
    expect(db.label.get("new")).toBe("workout");
  });

  it("brings a hidden workout back when Hevy has it again", async () => {
    const db = store(["a", "b"]);
    await run(hevy(["a"]), db, 1);
    expect(db.label.get("b")).toBe("workout_deleted");
    const r = await run(hevy(["a", "b"]), db, 2);
    expect(r).toMatchObject({ ran: true, fetched: 1, hidden: 0 });
    expect(db.label.get("b")).toBe("workout");
  });

  it.each([
    ["a page failed", hevy(["a", "b", "c"], { failPage: 2, alive: ["a", "b", "c"] })],
    ["the list is empty", hevy([])],
    ["the count changed during the read", hevy(["a", "c"], { count: [3, 2] })],
    ["the ids do not add up to the count", hevy(["a", "c"], { count: [3, 3] })],
    ["the list is of another account", hevy(["x", "y"])],
  ])("changes nothing when %s", async (_why, client) => {
    const db = store(["a", "b", "c"]);
    const r = await run(client, db, 2);
    expect(r).toMatchObject({ ran: true, hidden: 0, fetched: 0 });
    expect(r.note).not.toBe("");
    expect([...db.label.values()]).toEqual(["workout", "workout", "workout"]);
    expect(db.loads.size).toBe(3);
  });

  it("keeps a workout that Hevy still answers for by id", async () => {
    const db = store(["a", "b"]);
    const r = await run(hevy(["a"], { alive: ["a", "b"] }), db, 1);
    expect(r.hidden).toBe(0);
    expect(db.label.get("b")).toBe("workout");
  });

  it("reads the whole list once a day while the counts agree", async () => {
    const db = store(["a", "b"]);
    const client = hevy(["a", "b"]);
    await run(client, db, 2);
    const pages = client.getWorkouts.mock.calls.length;
    expect((await run(client, db, 2, new Date(NOW.getTime() + 3_600_000))).ran).toBe(false);
    expect(client.getWorkouts.mock.calls.length).toBe(pages);
    expect((await run(client, db, 2, new Date(NOW.getTime() + 24 * 3_600_000))).ran).toBe(true);
  });
});

describe("compareIsDue", () => {
  const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
  const done = { comparedAt: NOW.toISOString(), triedAt: NOW.toISOString(), difference: 0 };
  it("is due at once when the counts begin to differ", () => {
    expect(compareIsDue(done, 0, at(1))).toBe(false);
    expect(compareIsDue(done, 1, at(1))).toBe(true);
  });
  it("does not read again every hour for a difference it already looked at", () => {
    expect(compareIsDue({ ...done, difference: 1 }, 1, at(1))).toBe(false);
    expect(compareIsDue({ ...done, difference: 1 }, 1, at(24))).toBe(true);
  });
  it("tries an incomplete read again after some hours, not a day", () => {
    const failed = { ...done, comparedAt: null };
    expect(compareIsDue(failed, 1, at(1))).toBe(false);
    expect(compareIsDue(failed, 1, at(3))).toBe(true);
  });
});

describe("readWholeList", () => {
  it("returns every workout of every page", async () => {
    const r = await readWholeList(asClient(hevy(["a", "b", "c", "d", "e"])));
    expect("workouts" in r && [...r.workouts.keys()]).toEqual(["a", "b", "c", "d", "e"]);
  });
});

/**
 * A row of workout_enrichment outlives its workout, so a reader of that table alone counts hidden
 * workouts. Each such query has to ask hevy_raw_data for the live label, or be listed here with why.
 */
describe("every reader of workout_enrichment leaves hidden workouts out", () => {
  const ALLOWED: Record<string, string> = {
    "lib/gym-watch.ts": "which Garmin activities are taken, and a hidden workout's copy still is",
    "lib/hevy-enrich-run.ts": "which workouts already have a row, and the recent heart rates",
    "lib/hevy-match.ts": "the false claims it clears",
    "lib/pmc-stream.ts": "the Garmin copy of a hidden workout must stay out of the load too",
    "app/api/workout/[id]/route.ts": "asked only for a workout already found by its live label",
    "app/api/workout/[id]/image/route.tsx": "asked only for a workout already found by its live label",
    "app/api/workouts/exercise/route.ts": "asked only for workouts already found by their live label",
  };
  const root = join(__dirname, "..");
  const files = (["app", "lib"] as const).flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."));
  const bare = (text: string) =>
    [...text.matchAll(/(?:sql|query)[^`]{0,20}`([^`]*\bFROM workout_enrichment\b[^`]*)`/g)]
      .filter((m) => !m[1].includes("endpoint_name = 'workout'"));

  it("finds a reader that forgot", () => {
    expect(bare("sql`SELECT calories FROM workout_enrichment WHERE workout_date = 1`")).toHaveLength(1);
    expect(bare("sql`SELECT 1 FROM workout_enrichment we JOIN hevy_raw_data h ON h.endpoint_name = 'workout'`")).toHaveLength(0);
  });
  it("and there is none", () => {
    const forgot = files.filter((f) => !(f in ALLOWED) && bare(readFileSync(join(root, f), "utf8")).length > 0);
    expect(forgot).toEqual([]);
  });
});
