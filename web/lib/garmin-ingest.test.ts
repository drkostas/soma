import { describe, it, expect } from "vitest";
import {
  toPath, athleteToday, getStaleDates, lateWeighInDates, lateActivityDates, listActivitiesBetween, checkLateActivities,
  pacedClient, syncDay, syncActivitiesForDate, type IngestClient,
} from "./garmin-ingest";
import { TooManyRequestsError } from "garmin-auth";
import { buildRequest, DAILY_ENDPOINTS, RANGE_ENDPOINTS } from "garmin-auth/endpoints";
import type { QueryFn } from "./db";

describe("toPath — connectapi query serialization", () => {
  it("appends params as a query string, no params → bare url", () => {
    expect(toPath({ url: "/x/y", params: null })).toBe("/x/y");
    expect(toPath(buildRequest(DAILY_ENDPOINTS.heart_rates, { display: "U", cdate: "2026-07-13" })))
      .toBe("/wellness-service/wellness/dailyHeartRate/U?date=2026-07-13");
    expect(toPath(buildRequest(DAILY_ENDPOINTS.sleep_data, { display: "U", cdate: "2026-07-13" })))
      .toBe("/wellness-service/wellness/dailySleepData/U?date=2026-07-13&nonSleepBufferMinutes=60");
  });
});

describe("athleteToday, their date in their zone (was misnamed todayNyc)", () => {
  it("returns YYYY-MM-DD in the athlete's timezone, Athens by default (soma#872)", () => {
    // 2026-07-12 21:30 UTC is already 2026-07-13 in Athens (EEST, +3); New York would still say the 12th.
    expect(athleteToday(new Date("2026-07-12T21:30:00Z"))).toBe("2026-07-13");
    expect(athleteToday(new Date("2026-07-13T12:00:00Z"))).toBe("2026-07-13");
  });
});

// Minimal mock QueryFn: routes by the SQL text of the first template chunk.
function mockSql(hrRows: unknown[], partialRows: unknown[]): QueryFn {
  return ((strings: TemplateStringsArray) => {
    const sql = strings.join(" ");
    if (sql.includes("heartRateValues")) return Promise.resolve(hrRows);
    if (sql.includes("daily_health_summary")) return Promise.resolve(partialRows);
    return Promise.resolve([]);
  }) as unknown as QueryFn;
}

describe("getStaleDates", () => {
  const now = new Date("2026-07-13T12:00:00Z"); // NY: 2026-07-13

  it("always includes today", async () => {
    const dates = await getStaleDates(mockSql([], []), 14, now);
    expect(dates).toContain("2026-07-13");
  });

  it("with a recent complete HR day, re-syncs days AFTER it (not the complete day itself)", async () => {
    // complete day 2026-07-11, today 07-13 → days_back=2 → adds 07-13, 07-12 (Python range(2)).
    // The complete day 07-11 is NOT re-synced.
    const dates = await getStaleDates(mockSql([{ date: "2026-07-11", pts: 700 }], []), 14, now);
    expect(dates).toEqual(expect.arrayContaining(["2026-07-12", "2026-07-13"]));
    expect(dates).not.toContain("2026-07-11");
    expect(dates).not.toContain("2026-07-01");
  });

  it("with no complete HR day, includes the whole lookback window", async () => {
    const dates = await getStaleDates(mockSql([{ date: "2026-07-12", pts: 100 }], []), 14, now);
    expect(dates.length).toBeGreaterThanOrEqual(14);
  });

  it("folds in partial-health-summary dates", async () => {
    const dates = await getStaleDates(mockSql([{ date: "2026-07-12", pts: 700 }], [{ date: "2026-07-09" }]), 14, now);
    expect(dates).toContain("2026-07-09");
  });

  it("returns dates sorted descending", async () => {
    const dates = await getStaleDates(mockSql([{ date: "2026-07-11", pts: 700 }], []), 14, now);
    const sorted = [...dates].sort().reverse();
    expect(dates).toEqual(sorted);
  });
});

/**
 * ⛔ TWO CLOCKS IN ONE FUNCTION (soma#1123). `getStaleDates` took "today" from their zone in TypeScript
 * and measured its windows from `CURRENT_DATE`, which is New York's. Just after their midnight they
 * disagree by a day. The windows must be measured from the same date the function calls today.
 */
describe("getStaleDates measures its windows from THEIR date, not the database's", () => {
  // 00:30 on 2 October in Athens is still 1 October in New York.
  const justAfterHisMidnight = new Date("2026-10-01T21:30:00Z");

  it("hands their date to every query that has a window", async () => {
    const seen: Array<{ text: string; values: unknown[] }> = [];
    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      seen.push({ text: strings.join("?"), values });
      return Promise.resolve([]);
    }) as unknown as QueryFn;
    const dates = await getStaleDates(sql, 14, justAfterHisMidnight);
    expect(dates).toContain("2026-10-02");
    const windowed = seen.filter((q) => q.text.includes("::date"));
    expect(windowed.length).toBeGreaterThanOrEqual(2);
    for (const q of windowed) {
      expect(q.text).not.toMatch(/CURRENT_DATE/i);
      expect(q.values).toContain("2026-10-02");
      expect(q.values).not.toContain("2026-10-01");
    }
  });
});

/**
 * ⛔ A WEIGH-IN THAT REACHES GARMIN LATE WAS NEVER COLLECTED. `getStaleDates` re-fetches a day only while
 * its heart rate is incomplete or its health summary looks partial, so a weigh-in typed into Garmin the
 * next evening, after the day was already complete, was never picked up. One range call says which days
 * Garmin holds a weigh-in; any of those soma has no row for gets fetched again.
 */
describe("lateWeighInDates", () => {
  const range = (dates: string[]) => ({
    dailyWeightSummaries: dates.map((d) => ({ summaryDate: d, allWeightMetrics: [{ calendarDate: d, weight: 74500 }] })),
  });

  it("names a day Garmin has a weigh-in for and soma does not", () => {
    expect(lateWeighInDates(range(["2026-09-28", "2026-09-24"]), ["2026-09-24"])).toEqual(["2026-09-28"]);
  });

  it("names nothing when soma already holds every day", () => {
    expect(lateWeighInDates(range(["2026-09-28", "2026-09-24"]), ["2026-09-24", "2026-09-28"])).toEqual([]);
  });

  it("ignores a day whose summary has no samples in it", () => {
    const r = { dailyWeightSummaries: [{ summaryDate: "2026-09-28", allWeightMetrics: [] }] };
    expect(lateWeighInDates(r, [])).toEqual([]);
  });

  it("copes with an empty or unexpected answer instead of throwing", () => {
    expect(lateWeighInDates({}, [])).toEqual([]);
    expect(lateWeighInDates(null, [])).toEqual([]);
    expect(lateWeighInDates({ dailyWeightSummaries: "nope" }, [])).toEqual([]);
  });

  it("takes the sample's own date when the summary has none", () => {
    const r = { dailyWeightSummaries: [{ allWeightMetrics: [{ calendarDate: "2026-09-21" }] }] };
    expect(lateWeighInDates(r, [])).toEqual(["2026-09-21"]);
  });
});

/**
 * ⛔ AN ACTIVITY THAT REACHES GARMIN LATE WAS NEVER COLLECTED. Activity discovery runs only for the days
 * `getStaleDates` names, and it names a day by its heart rate and health summary. A run uploaded the next
 * day, onto a day already complete by those measures, was never discovered, stored or bridged. One list over
 * the window says which activities Garmin holds; the day of any soma has no summary for gets fetched again.
 */
describe("lateActivityDates", () => {
  const entry = (id: number | string, start: string) => ({ activityId: id, startTimeLocal: start });

  it("names the day of an activity Garmin lists and soma has not stored", () => {
    const listed = [entry(21001, "2026-12-22 11:02:39"), entry(21000, "2026-12-20 08:33:43")];
    expect(lateActivityDates(listed, [21000])).toEqual(["2026-12-22"]);
  });

  it("names nothing when every listed activity is stored", () => {
    const listed = [entry(21001, "2026-12-22 11:02:39"), entry(21000, "2026-12-20 08:33:43")];
    expect(lateActivityDates(listed, [21000, 21001])).toEqual([]);
  });

  it("matches a stored id that comes back from the database as text", () => {
    expect(lateActivityDates([entry(23456789012, "2026-12-22 11:02:39")], ["23456789012"])).toEqual([]);
    expect(lateActivityDates([entry("23456789012", "2026-12-22 11:02:39")], [23456789012])).toEqual([]);
  });

  it("names a day once when two of its activities are missing, newest day first", () => {
    const listed = [
      entry(3, "2026-12-14 18:00:00"), entry(2, "2026-12-14 07:00:00"), entry(1, "2026-12-09 07:00:00"),
      entry(4, "2026-12-20 07:00:00"),
    ];
    expect(lateActivityDates(listed, [])).toEqual(["2026-12-20", "2026-12-14", "2026-12-09"]);
  });

  it("names a day that holds one stored and one missing activity", () => {
    const listed = [entry(2, "2026-12-14 18:00:00"), entry(1, "2026-12-14 07:00:00")];
    expect(lateActivityDates(listed, [1])).toEqual(["2026-12-14"]);
  });

  it("takes the local start date, not the GMT one, since Garmin files the activity under its local day", () => {
    // 00:30 local time in a zone two hours ahead of GMT is still the day before in GMT.
    const listed = [{ activityId: 9, startTimeLocal: "2026-12-22 00:30:00", startTimeGMT: "2026-12-21 22:30:00" }];
    expect(lateActivityDates(listed, [])).toEqual(["2026-12-22"]);
  });

  it("leaves out an entry with no id or no start time, which names no day", () => {
    const listed = [
      { startTimeLocal: "2026-12-22 11:02:39" }, { activityId: 5 }, { activityId: 6, startTimeLocal: null },
      { activityId: 7, startTimeLocal: "not a date" }, null,
    ];
    expect(lateActivityDates(listed, [])).toEqual([]);
  });

  it("copes with an empty or unexpected answer instead of throwing", () => {
    expect(lateActivityDates([], [])).toEqual([]);
    expect(lateActivityDates(null, [])).toEqual([]);
    expect(lateActivityDates({ activities: [] }, [])).toEqual([]);
  });
});

describe("listActivitiesBetween", () => {
  /** A client that answers the activity list from `all`, by the start and limit each call asks for. */
  function fakeClient(all: unknown[]) {
    const paths: string[] = [];
    const client = {
      connectapi: async <T = unknown>(path: string): Promise<T> => {
        paths.push(path);
        const q = new URLSearchParams(path.split("?")[1]);
        const start = Number(q.get("start"));
        return all.slice(start, start + Number(q.get("limit"))) as T;
      },
    };
    return { client, paths };
  }
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ activityId: i + 1 }));

  it("asks Garmin for the whole range in one call when it fits a page", async () => {
    const { client, paths } = fakeClient(many(3));
    const r = await listActivitiesBetween(client, "2026-12-09", "2026-12-23");
    expect(r).toEqual({ activities: many(3), complete: true });
    expect(paths).toEqual([
      "/activitylist-service/activities/search/activities?startDate=2026-12-09&endDate=2026-12-23&start=0&limit=100",
    ]);
  });

  it("reads further pages until one comes back short", async () => {
    const { client, paths } = fakeClient(many(5));
    const r = await listActivitiesBetween(client, "2026-12-09", "2026-12-23", 2);
    expect(r.activities).toHaveLength(5);
    expect(r.complete).toBe(true);
    expect(paths.map((p) => new URLSearchParams(p.split("?")[1]).get("start"))).toEqual(["0", "2", "4"]);
  });

  it("stops on an empty page when the count is an exact multiple of the page size", async () => {
    const { client, paths } = fakeClient(many(4));
    const r = await listActivitiesBetween(client, "2026-12-09", "2026-12-23", 2);
    expect(r).toEqual({ activities: many(4), complete: true });
    expect(paths).toHaveLength(3);
  });

  it("says the list was cut when the last page allowed is still full", async () => {
    const { client, paths } = fakeClient(many(9));
    const r = await listActivitiesBetween(client, "2026-12-09", "2026-12-23", 2, 3);
    expect(r.activities).toHaveLength(6);
    expect(r.complete).toBe(false);
    expect(paths).toHaveLength(3);
  });

  it("treats an answer that is not a list as no activities", async () => {
    const client = { connectapi: async <T = unknown>(): Promise<T> => ({ error: "nope" }) as T };
    expect(await listActivitiesBetween(client, "2026-12-09", "2026-12-23")).toEqual({ activities: [], complete: true });
  });
});

describe("checkLateActivities", () => {
  // A client that answers one page of activities, and a database that holds the given ids.
  const clientWith = (listed: unknown[]) => {
    const paths: string[] = [];
    return { paths, connectapi: async (path: string) => { paths.push(path); return listed as never; } };
  };
  const dbHolding = (ids: string[]) => {
    const asked: unknown[][] = [];
    const sql = ((_strings: TemplateStringsArray, ...values: unknown[]) => {
      asked.push(values);
      const wanted = values[0] as string[];
      return Promise.resolve(ids.filter((id) => wanted.includes(id)).map((id) => ({ id })));
    }) as unknown as QueryFn;
    return { sql, asked };
  };
  const run = { activityId: 101, startTimeLocal: "2026-12-20 08:00:00" };
  const lift = { activityId: 102, startTimeLocal: "2026-12-22 18:30:00" };

  it("asks for the 14 days up to the given day", async () => {
    const client = clientWith([]);
    await checkLateActivities(client, dbHolding([]).sql, "2026-12-23");
    expect(client.paths[0]).toContain("startDate=2026-12-09&endDate=2026-12-23");
  });

  it("says how many were listed and names no day when every one is stored", async () => {
    const check = await checkLateActivities(clientWith([run, lift]), dbHolding(["101", "102"]).sql, "2026-12-23");
    expect(check).toEqual({ listed: 2, complete: true, late: [] });
  });

  it("names the day of a listed activity that is not stored", async () => {
    const check = await checkLateActivities(clientWith([run, lift]), dbHolding(["101"]).sql, "2026-12-23");
    expect(check).toEqual({ listed: 2, complete: true, late: ["2026-12-22"] });
  });

  it("asks the database only for the listed ids", async () => {
    const db = dbHolding(["101", "999"]);
    await checkLateActivities(clientWith([run, lift]), db.sql, "2026-12-23");
    expect(db.asked).toEqual([[["101", "102"]]]);
  });

  it("does not ask the database when Garmin lists nothing", async () => {
    const db = dbHolding(["101"]);
    const check = await checkLateActivities(clientWith([]), db.sql, "2026-12-23");
    expect(check).toEqual({ listed: 0, complete: true, late: [] });
    expect(db.asked).toEqual([]);
  });
});

/** A client that answers `{ ok: 1 }`, and a 429 from its `limit`-th read on. */
function garmin(limit = Infinity) {
  const asked: string[] = [];
  const read = async (path: string) => {
    asked.push(path);
    if (asked.length >= limit) throw Object.assign(new Error("429"), { status: 429 });
    return { ok: 1 };
  };
  return { asked, client: { connectapi: read, getBytes: read } as unknown as IngestClient };
}

/** Records the endpoint name of every raw row written. */
function rawRows() {
  const names: string[] = [];
  const sql = ((strings: TemplateStringsArray, ...v: unknown[]) => {
    if (strings.join(" ").includes("INSERT INTO garmin_")) names.push(String(v[1]));
    return Promise.resolve([]);
  }) as unknown as QueryFn;
  return { names, sql };
}

const NO_WAIT = { delay: 0, maxRetries: 2, baseWait: 0 };

describe("pacedClient (#1339)", () => {
  it("asks once more after a refusal, then asks nothing", async () => {
    const { asked, client } = garmin(2);
    const paced = pacedClient(client, NO_WAIT);
    await expect(paced.connectapi("/a")).resolves.toEqual({ ok: 1 });
    await expect(paced.connectapi("/b")).rejects.toBeInstanceOf(TooManyRequestsError);
    await expect(paced.connectapi("/c")).rejects.toBeInstanceOf(TooManyRequestsError);
    await expect(paced.getBytes("/d")).rejects.toBeInstanceOf(TooManyRequestsError);
    expect(asked).toEqual(["/a", "/b", "/b"]);
  });

  it("goes on after any other failure", async () => {
    let n = 0;
    const read = async () => {
      if (++n === 1) throw Object.assign(new Error("404"), { status: 404 });
      return "ok";
    };
    const paced = pacedClient({ connectapi: read, getBytes: read } as unknown as IngestClient, NO_WAIT);
    await expect(paced.connectapi("/a")).rejects.toThrow("404");
    await expect(paced.connectapi("/b")).resolves.toBe("ok");
  });
});

describe("a run that Garmin stops half way leaves the day to be fetched again (#1339)", () => {
  it("writes heart_rates last, the row that marks a day complete", async () => {
    const { names, sql } = rawRows();
    await syncDay(pacedClient(garmin().client, NO_WAIT), sql, "U", "2026-07-13");
    expect(names).toHaveLength(Object.keys(DAILY_ENDPOINTS).length + Object.keys(RANGE_ENDPOINTS).length);
    expect(names.at(-1)).toBe("heart_rates");
  });

  it("stops the day at the refusal, with what it has and no heart_rates", async () => {
    const { names, sql } = rawRows();
    const g = garmin(5);
    await expect(syncDay(pacedClient(g.client, NO_WAIT), sql, "U", "2026-07-13")).rejects.toBeInstanceOf(TooManyRequestsError);
    expect(names).toHaveLength(4);
    expect(names).not.toContain("heart_rates");
    expect(g.asked).toHaveLength(6);
  });

  it("writes an activity's summary only once its details are in", async () => {
    const list = [{ activityId: 7, activityType: { typeKey: "running" } }];
    const run = async (limit: number) => {
      const { names, sql } = rawRows();
      let n = 0;
      const read = async () => {
        n += 1;
        if (n >= limit) throw Object.assign(new Error("429"), { status: 429 });
        return n === 1 ? list : { ok: 1 };
      };
      const client = pacedClient({ connectapi: read, getBytes: read } as unknown as IngestClient, NO_WAIT);
      const error = await syncActivitiesForDate(client, sql, "2026-07-13").then(() => null, (e) => e);
      return { names, error };
    };
    const whole = await run(Infinity);
    expect(whole.error).toBeNull();
    expect(whole.names.slice(-2)).toEqual(["details", "summary"]);
    const stopped = await run(4);
    expect(stopped.error).toBeInstanceOf(TooManyRequestsError);
    expect(stopped.names).not.toContain("details");
    expect(stopped.names).not.toContain("summary");
  });
});
