import { describe, it, expect, vi } from "vitest";
import { computeWeeklyWrapup } from "macro-engine-core";
import { dayBack } from "./calendar-days";
import {
  buildReviewDays,
  milestoneStats,
  recordMilestones,
  streakDays,
  type ReviewDayRow,
} from "./reviews";

vi.mock("./notify-push", () => ({ sendPush: vi.fn(async () => 1) }));

function row(date: string, o: Partial<ReviewDayRow> = {}): ReviewDayRow {
  return {
    date,
    status: "closed",
    closed_by: "user",
    coverage: 1,
    target_calories: 2000,
    actual_calories: 2000,
    actual_protein: 150,
    tdee_used: 2600,
    deficit_used: 500,
    ...o,
  };
}

/** An auto-closed day with nothing logged, the shape of 155 of 163 such days on 11 Dec 2026. */
function unlogged(date: string): ReviewDayRow {
  return row(date, { closed_by: "auto", coverage: 0, actual_calories: 0, actual_protein: 0 });
}

describe("buildReviewDays", () => {
  it("passes a day nobody logged as not closed, never as 0 kcal eaten", () => {
    const days = buildReviewDays([unlogged("2026-12-05")], [], new Set(), "2026-12-05", "2026-12-05");
    expect(days[0]).toMatchObject({ day: "2026-12-05", wasClosed: false, actualKcal: 0 });
    // The package leaves it out of adherence and the averages, so an unlogged week is not graded F.
    const w = computeWeeklyWrapup(days, { weightKg: 75 });
    expect(w.daysClosed).toBe(0);
    expect(w.avgKcal).toBe(0);
  });

  it("counts a day closed by the person, and an auto-closed day with every slot logged", () => {
    const days = buildReviewDays(
      [row("2026-12-01"), row("2026-12-02", { closed_by: "auto", coverage: 1 })],
      [],
      new Set(),
      "2026-12-01",
      "2026-12-02",
    );
    expect(days.map((d) => d.wasClosed)).toEqual([true, true]);
  });

  it("fills a date with no row as a day with nothing planned or logged", () => {
    const days = buildReviewDays([row("2026-12-01")], [], new Set(), "2026-12-01", "2026-12-03");
    expect(days).toHaveLength(3);
    expect(days[1]).toMatchObject({ day: "2026-12-02", wasClosed: false, targetKcal: 0, tdeeKcal: null });
  });

  it("puts each weigh-in on its date and marks the training dates", () => {
    const days = buildReviewDays(
      [row("2026-12-01"), row("2026-12-02")],
      [{ date: "2026-12-02", weightKg: 74.4 }],
      new Set(["2026-12-01"]),
      "2026-12-01",
      "2026-12-02",
    );
    expect(days.map((d) => [d.weightKg, d.hadTraining])).toEqual([[null, true], [74.4, false]]);
  });

  it("grades a week from its logged days only", () => {
    // Five logged days on target and two unlogged ones: adherence is 5 of 5, not 5 of 7.
    const rows = [
      ...["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].map((d) => row(d)),
      unlogged("2026-12-06"),
      unlogged("2026-12-07"),
    ];
    const w = computeWeeklyWrapup(buildReviewDays(rows, [], new Set(), "2026-12-01", "2026-12-07"), { weightKg: 75 });
    expect(w).toMatchObject({ daysTotal: 7, daysClosed: 5, adherencePct: 100, avgKcal: 2000, grade: "A" });
  });
});

describe("streakDays", () => {
  it("keeps only logged days with the numbers the streak needs, newest first", () => {
    const out = streakDays([
      row("2026-12-01"),
      unlogged("2026-12-02"),
      row("2026-12-03", { tdee_used: null }),
      row("2026-12-04"),
    ]);
    expect(out.map((d) => d.date)).toEqual(["2026-12-04", "2026-12-01"]);
  });
});

describe("milestoneStats", () => {
  it("never counts an unlogged auto-closed day as a deficit day or a closed day", () => {
    // Ten unlogged days would each read 2600 - 0 >= 400 as a hit and make a 10-day streak.
    const rows = Array.from({ length: 10 }, (_, i) => unlogged(dayBack("2026-12-10", i)));
    expect(milestoneStats(rows, 0, [])).toMatchObject({ streak: 0, longestStreak: 0, daysClosed: 0 });
  });

  it("counts the streak over logged days in a row", () => {
    const rows = ["2026-12-08", "2026-12-09", "2026-12-10"].map((d) => row(d, { actual_calories: 2100 }));
    expect(milestoneStats(rows, 9, [])).toMatchObject({ streak: 3, longestStreak: 3, daysClosed: 3, totalMealsLogged: 9 });
  });

  it("counts weight lost only as a drop to a later weigh-in", () => {
    const up = [{ date: "2026-01-01", weightKg: 70 }, { date: "2026-06-01", weightKg: 75 }];
    expect(milestoneStats([], 0, up).kgLost).toBe(0);
    const down = [{ date: "2026-01-01", weightKg: 80 }, { date: "2026-06-01", weightKg: 74.5 }];
    expect(milestoneStats([], 0, down).kgLost).toBe(5.5);
  });
});

/**
 * A fake database for recordMilestones: it answers the reads the stats need and keeps the
 * nutrition_milestone rows in memory.
 */
function fakeDb(o: { rows: ReviewDayRow[]; meals: number; recorded: { milestone_id: string; achieved_on: string | null }[] }) {
  const inserts: { id: string; on: string | null }[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("FROM nutrition_day")) return Promise.resolve(o.rows);
    if (text.includes("FROM meal_log")) return Promise.resolve([{ c: o.meals }]);
    if (text.includes("FROM weight_log")) return Promise.resolve([]);
    if (text.includes("INSERT INTO nutrition_milestone")) {
      const id = String(values[0]);
      if (o.recorded.some((r) => r.milestone_id === id)) return Promise.resolve([]);
      const on = values[1] === null ? null : String(values[1]);
      o.recorded.push({ milestone_id: id, achieved_on: on });
      inserts.push({ id, on });
      return Promise.resolve([{ milestone_id: id }]);
    }
    if (text.includes("FROM nutrition_milestone")) return Promise.resolve(o.recorded);
    // A nested fragment (the date range) is passed through as a value.
    return { strings, values } as unknown as Promise<unknown[]>;
  };
  return { sql: sql as never, inserts };
}

describe("recordMilestones", () => {
  it("records what was already reached with no date and no push on its first run", async () => {
    const { sql, inserts } = fakeDb({ rows: [row("2026-12-10")], meals: 3, recorded: [] });
    const r = await recordMilestones(sql, "2026-12-11");
    expect(r.firstRun).toBe(true);
    expect(r.pushed).toBe(0);
    expect(inserts).toEqual([{ id: "first_meal", on: null }, { id: "first_close", on: null }]);
  });

  it("records a new milestone with the day and sends its push, and never records one twice", async () => {
    const db = { rows: [row("2026-12-10")], meals: 100, recorded: [{ milestone_id: "first_meal", achieved_on: null }, { milestone_id: "first_close", achieved_on: null }] };
    const { sql, inserts } = fakeDb(db);
    const r = await recordMilestones(sql, "2026-12-11");
    expect(r).toMatchObject({ firstRun: false, recorded: ["meals_100"], pushed: 1 });
    expect(inserts).toEqual([{ id: "meals_100", on: "2026-12-11" }]);
    const again = await recordMilestones(fakeDb(db).sql, "2026-12-12");
    expect(again.recorded).toEqual([]);
  });
});
