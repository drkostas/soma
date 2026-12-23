import { describe, it, expect } from "vitest";
import { dailyHrToPoints } from "hevy2garmin";
import { resolveHrDecision, filterHrInWindow, windowDates } from "./hevy-enrich";
import golden from "./hevy-enrich.golden.json";

// The fixture's shape, stated once.
const g = golden as {
  cases: {
    in: { daily: number[]; recent: number[] };
    out: { source: string; samples: number[] };
  }[];
};

describe("resolveHrDecision — Python parity (resolve_hr_samples decision)", () => {
  it("matches Python across all branches (daily / avg_N / static, round-half-even)", () => {
    for (const c of g.cases) {
      const out = resolveHrDecision(c.in.daily, c.in.recent);
      expect(out.source).toBe(c.out.source);
      expect(out.samples).toEqual(c.out.samples);
    }
  });
});

describe("filterHrInWindow", () => {
  // A 45 minute workout. `at` is a time in seconds from its start.
  const START = Date.parse("2026-07-13T10:00:00Z");
  const END = START + 45 * 60_000;
  const at = (seconds: number) => START + seconds * 1000;

  const raw = { heartRateValues: [[at(0), 120], [at(120), null], [at(240), 130], [END + 10 * 60_000, 140]] };

  it("keeps the readings of the workout, without the empty ones", () => {
    expect(filterHrInWindow([raw], START, END)).toEqual([120, 130]);
  });

  it("keeps a reading up to one minute outside the workout, as hevy2garmin does (#1339)", () => {
    const edges = {
      heartRateValues: [
        [at(-90), 80],
        [at(-30), 95],
        [at(600), 120],
        [END + 30_000, 110],
        [END + 90_000, 85],
      ],
    };
    expect(filterHrInWindow([edges], START, END)).toEqual([95, 120, 110]);
  });

  it("the minute is counted to the millisecond on both sides", () => {
    const limits = {
      heartRateValues: [[at(-60) - 1, 70], [at(-60), 71], [END + 60_000, 72], [END + 60_001, 73]],
    };
    expect(filterHrInWindow([limits], START, END)).toEqual([71, 72]);
  });

  it("is the package's slice of each row, in the order the rows came", () => {
    const day1: Array<[number, number | null]> = [[at(-30), 95], [at(300), 121.9], [at(900), null]];
    const day2: Array<[number, number | null]> = [[at(1500), 133], [END + 45_000, 101], [END + 5 * 60_000, 88]];
    const expected = [day2, day1].flatMap((values) =>
      dailyHrToPoints(values, new Date(START), new Date(END)).map((point) => point.hr),
    );
    expect(expected).toEqual([133, 101, 95, 121]);
    expect(filterHrInWindow([{ heartRateValues: day2 }, { heartRateValues: day1 }], START, END)).toEqual(expected);
  });

  it("merges multiple raw rows and skips malformed entries", () => {
    const raw2 = { heartRateValues: [[at(150), 125.7], [at(200)], [END + 20 * 60_000, 150]] };
    expect(filterHrInWindow([raw, raw2], START, END)).toEqual([120, 130, 125]);
  });

  it("empty on no heartRateValues", () => {
    expect(filterHrInWindow([{}, { heartRateValues: null }], START, END)).toEqual([]);
  });

  it("a time that is no date keeps nothing", () => {
    expect(filterHrInWindow([raw], Number.NaN, END)).toEqual([]);
    expect(filterHrInWindow([raw], START, Number.NaN)).toEqual([]);
  });
});

describe("windowDates", () => {
  it("returns day-before, day-of, day-after in UTC", () => {
    expect(windowDates("2026-07-13T10:00:00Z")).toEqual(["2026-07-12", "2026-07-13", "2026-07-14"]);
  });
  it("handles month boundary", () => {
    expect(windowDates("2026-08-01T00:30:00Z")).toEqual(["2026-07-31", "2026-08-01", "2026-08-02"]);
  });
});
