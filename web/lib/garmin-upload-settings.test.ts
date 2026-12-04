import { describe, it, expect } from "vitest";
import type { QueryFn } from "./db";
import {
  loadCustomMappings,
  parseSetTimingInput,
  readPhotosSetting,
  readSetTiming,
} from "./garmin-upload-settings";
import { parseStartDateInput, readStartDate } from "./garmin-start-date";
import { getGarminSyncSettings, getWatchSettings } from "./gym-watch";

const ruleDb = (garmin: unknown): QueryFn =>
  (async (strings: TemplateStringsArray) => (strings.join("?").includes("FROM sync_rules") ? [{ garmin }] : [])) as unknown as QueryFn;

describe("set timing (#1278)", () => {
  it("reads the saved fields into the engine's names, and nothing else", () => {
    expect(
      readSetTiming({ working_set_seconds: 50, rest_between_sets_seconds: 0, warmup_set_seconds: "30", other: 9 }),
    ).toEqual({ workingSetS: 50, restSetsS: 0 });
  });

  it("drops a value out of range, so the engine's default applies", () => {
    expect(readSetTiming({ working_set_seconds: 0, warmup_set_seconds: 3601, rest_between_exercises_seconds: 1.5 })).toEqual({});
    expect(readSetTiming(null)).toEqual({});
  });

  it("checks a form for saving, dropping blank fields", () => {
    expect(parseSetTimingInput({ working_set_seconds: "45", warmup_set_seconds: "", rest_between_sets_seconds: 0 })).toEqual({
      timing: { working_set_seconds: 45, rest_between_sets_seconds: 0 },
    });
    expect(parseSetTimingInput({})).toEqual({ timing: {} });
  });

  it("refuses a set of 0 s, an hour and a second, a fraction, or something that is not a form", () => {
    expect(parseSetTimingInput({ working_set_seconds: 0 })).toEqual({
      error: "Working set must be a whole number of seconds from 1 to 3600",
    });
    expect("error" in parseSetTimingInput({ rest_between_exercises_seconds: 3601 })).toBe(true);
    expect("error" in parseSetTimingInput({ warmup_set_seconds: "2.5" })).toBe(true);
    expect("error" in parseSetTimingInput([])).toBe(true);
  });
});

describe("the photo switch", () => {
  it("is on unless the rule says false", () => {
    expect(readPhotosSetting(undefined)).toBe(true);
    expect(readPhotosSetting(true)).toBe(true);
    expect(readPhotosSetting(false)).toBe(false);
  });
});

describe("getGarminSyncSettings", () => {
  it("reads the timing, the photo switch and the start date beside the watch settings", async () => {
    const s = await getGarminSyncSettings(
      ruleDb({
        watch_strategy: "describe",
        grace_minutes: 30,
        photos: false,
        set_timing: { working_set_seconds: 60 },
        start_date: "2026-09-01",
      }),
    );
    expect(s).toEqual({
      strategy: "describe",
      graceMinutes: 30,
      photos: false,
      timing: { workingSetS: 60 },
      startDate: "2026-09-01",
    });
  });

  it("a rule without them: photos on, the engine's timing and no start date", async () => {
    expect(await getGarminSyncSettings(ruleDb({}))).toEqual({
      strategy: "merge",
      graceMinutes: 120,
      photos: true,
      timing: {},
      startDate: null,
    });
  });

  it("getWatchSettings still answers only the two watch fields", async () => {
    expect(await getWatchSettings(ruleDb({ photos: false }))).toEqual({ strategy: "merge", graceMinutes: 120 });
  });
});

describe("loadCustomMappings", () => {
  it("keys each mapping by its Hevy name", async () => {
    const sql = (async () => [
      { hevy_name: "Zorb Press", category: 0, subcategory: 1 },
      { hevy_name: "Quokka Hold", category: "19", subcategory: null },
      { hevy_name: "", category: 3, subcategory: 0 },
      { hevy_name: "Bad", category: "x", subcategory: 0 },
    ]) as unknown as QueryFn;
    expect(await loadCustomMappings(sql)).toEqual({ "Zorb Press": [0, 1], "Quokka Hold": [19, 0] });
  });

  it("a database that cannot answer gives none, so the upload goes ahead", async () => {
    const sql = (async () => {
      throw new Error("relation custom_mappings does not exist");
    }) as unknown as QueryFn;
    expect(await loadCustomMappings(sql)).toEqual({});
  });
});

describe("the start date (#1279)", () => {
  const now = new Date("2026-12-04T12:00:00Z");

  it("reads a saved date, and treats anything else as no start date", () => {
    expect(readStartDate("2026-09-01")).toBe("2026-09-01");
    expect(readStartDate(" 2026-09-01 ")).toBe("2026-09-01");
    expect(readStartDate("01/09/2026")).toBeNull();
    expect(readStartDate(undefined)).toBeNull();
    expect(readStartDate(20260901)).toBeNull();
  });

  it("accepts a date up to today, and blank or null to clear it", () => {
    expect(parseStartDateInput("2026-09-01", now)).toEqual({ startDate: "2026-09-01" });
    expect(parseStartDateInput("2026-12-04", now)).toEqual({ startDate: "2026-12-04" });
    expect(parseStartDateInput("", now)).toEqual({ startDate: null });
    expect(parseStartDateInput(null, now)).toEqual({ startDate: null });
  });

  it("refuses a date it cannot read, or one in the future", () => {
    expect(parseStartDateInput("next monday", now)).toHaveProperty("error");
    expect(parseStartDateInput("2026-12-05", now)).toHaveProperty("error");
  });
});

describe("what the browser bundle can load (#1279)", () => {
  it("imports only types from hevy2garmin, since a client component reads SET_TIMING_FIELDS here", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./garmin-upload-settings.ts", import.meta.url), "utf8");
    const imports = src.match(/^import .* from "[^"]+";$/gm) ?? [];
    for (const line of imports) {
      if (line.includes('"hevy2garmin"') || line.includes('"pg"')) expect(line).toMatch(/^import type /);
    }
  });
});
