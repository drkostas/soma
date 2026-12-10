import { describe, it, expect } from "vitest";
import { dayDeficit, deficitBeforeReverse, isMode, modeOn, modeOptions, modePhaseOn, modeState, readModeSettings, type ModeChange } from "./diet-mode";

const change = (mode: ModeChange["mode"], effectiveDate: string): ModeChange => ({ mode, effectiveDate });

describe("modeState", () => {
  it("has no start for a mode set before the log existed", () => {
    const s = modeState("standard", [], "2026-12-10");
    expect(s).toMatchObject({ current: "standard", since: null, daysInMode: null, deficitPhaseStart: null });
  });

  it("does not trust a log whose last entry disagrees with the profile", () => {
    const s = modeState("maintenance", [change("aggressive", "2026-11-01")], "2026-12-10");
    expect(s.since).toBeNull();
    expect(s.current).toBe("maintenance");
  });

  it("counts the days in the mode and past its limit", () => {
    // An aggressive cut is limited to 84 days; 1 Sep to 10 Dec is 100.
    const log = [change("reverse", "2026-08-01"), change("aggressive", "2026-09-01")];
    const s = modeState("aggressive", log, "2026-12-10");
    expect(s.since).toBe("2026-09-01");
    expect(s.daysInMode).toBe(100);
    expect(s.maxDurationDays).toBe(84);
    expect(s.overLimitDays).toBe(16);
  });

  it("is inside the limit up to the day it is reached", () => {
    const log = [change("reverse", "2026-08-01"), change("aggressive", "2026-09-01")];
    expect(modeState("aggressive", log, "2026-11-24").overLimitDays).toBe(0);
  });

  it("dates the cut from the first deficit mode of an unbroken run", () => {
    const log = [change("maintenance", "2026-06-01"), change("standard", "2026-07-01"), change("aggressive", "2026-09-01")];
    const s = modeState("aggressive", log, "2026-12-10");
    expect(s.since).toBe("2026-09-01");
    expect(s.deficitPhaseStart).toBe("2026-07-01");
  });

  it("does not know when a cut began that reaches back past the log", () => {
    // Before the first entry the mode could have been standard, so the cut may be older.
    const log = [change("aggressive", "2026-09-01")];
    expect(modeState("aggressive", log, "2026-12-10").deficitPhaseStart).toBeNull();
  });

  it("has no cut outside a deficit mode", () => {
    const log = [change("standard", "2026-07-01"), change("maintenance", "2026-09-01")];
    expect(modeState("maintenance", log, "2026-12-10").deficitPhaseStart).toBeNull();
  });

  it("reads the log in date order whatever order it comes in", () => {
    const log = [change("aggressive", "2026-09-01"), change("maintenance", "2026-06-01"), change("standard", "2026-07-01")];
    expect(modeState("aggressive", log, "2026-12-10").deficitPhaseStart).toBe("2026-07-01");
  });
});

describe("modeOptions", () => {
  it("offers aggressive in tier T2 and not in T4", () => {
    const t2 = modeOptions("standard", "T2", 23.5).find((o) => o.mode === "aggressive")!;
    const t4 = modeOptions("standard", "T4", 12.5).find((o) => o.mode === "aggressive")!;
    expect(t2.allowed).toBe(true);
    expect(t4.allowed).toBe(false);
    expect(t4.reasonText).toBe("Not available at your tier");
  });

  it("asks for a reverse diet before leaving an aggressive cut for anything else", () => {
    const toMaintenance = modeOptions("aggressive", "T2", 23.5).find((o) => o.mode === "maintenance")!;
    expect(toMaintenance.allowed).toBe(false);
    expect(toMaintenance.reasonText).toBe("Switch to Reverse diet first");
  });

  it("lists every mode once, the current one allowed and marked", () => {
    const opts = modeOptions("standard", "T2", 23.5);
    expect(opts.map((o) => o.mode)).toEqual(["standard", "aggressive", "reverse", "maintenance", "bulk", "injured"]);
    expect(opts.filter((o) => o.current).map((o) => o.mode)).toEqual(["standard"]);
    expect(opts[0].allowed).toBe(true);
  });
});

describe("isMode", () => {
  it("accepts the six modes and nothing else", () => {
    expect(isMode("bulk")).toBe(true);
    expect(isMode("cut")).toBe(false);
    expect(isMode(undefined)).toBe(false);
  });
});

describe("modeOn", () => {
  const log = [change("standard", "2026-07-01"), change("aggressive", "2026-09-01"), change("reverse", "2026-11-24")];

  it("is the last change on or before the day", () => {
    expect(modeOn("reverse", log, "2026-10-15")).toBe("aggressive");
    expect(modeOn("reverse", log, "2026-09-01")).toBe("aggressive");
    expect(modeOn("reverse", log, "2026-08-31")).toBe("standard");
  });

  it("is the profile's mode before the first logged change", () => {
    expect(modeOn("reverse", log, "2026-06-01")).toBe("reverse");
  });
});

describe("modePhaseOn", () => {
  const log = [change("standard", "2026-07-01"), change("aggressive", "2026-09-01"), change("reverse", "2026-11-24")];

  it("gives the run holding the day, when it began and the mode before it", () => {
    expect(modePhaseOn("reverse", log, "2026-12-01")).toEqual({ mode: "reverse", since: "2026-11-24", previous: "aggressive" });
    expect(modePhaseOn("reverse", log, "2026-10-15")).toEqual({ mode: "aggressive", since: "2026-09-01", previous: "standard" });
  });

  it("dates a run from the first logged change, with the mode before it unknown", () => {
    expect(modePhaseOn("reverse", log, "2026-08-01")).toEqual({ mode: "standard", since: "2026-07-01", previous: null });
  });

  it("is the profile's mode with an unknown start before the log", () => {
    expect(modePhaseOn("maintenance", log, "2026-06-01")).toEqual({ mode: "maintenance", since: null, previous: null });
  });
});

describe("dayDeficit", () => {
  const base = { settings: { standard: 800 }, date: "2026-12-10", tdee: 2500, deficitAtEntry: null, goal: null };
  const phase = (mode: ModeChange["mode"], since: string | null = null) => ({ mode, since, previous: null });

  it("plans a standard cut's chosen deficit", () => {
    expect(dayDeficit({ ...base, phase: phase("standard") })).toMatchObject({ deficit: 800, source: "setting" });
  });

  it("plans less when a goal still ahead needs less, and never more", () => {
    const ahead = { dailyDeficit: 450, targetDate: "2027-03-01" };
    expect(dayDeficit({ ...base, phase: phase("standard"), goal: ahead })).toMatchObject({ deficit: 450, source: "goal" });
    expect(dayDeficit({ ...base, phase: phase("standard"), goal: { ...ahead, dailyDeficit: 1200 } }).deficit).toBe(800);
  });

  it("ignores a goal whose date has passed, and a goal reached plans no deficit", () => {
    expect(dayDeficit({ ...base, phase: phase("standard"), goal: { dailyDeficit: 0, targetDate: "2026-06-01" } }).deficit).toBe(800);
    expect(dayDeficit({ ...base, phase: phase("standard"), goal: { dailyDeficit: 0, targetDate: "2027-06-01" } }).deficit).toBe(0);
  });

  it("does not let a goal lower an aggressive cut below its own range", () => {
    expect(dayDeficit({ ...base, phase: phase("aggressive"), goal: { dailyDeficit: 300, targetDate: "2027-06-01" } }).deficit).toBe(800);
  });

  it("plans maintenance at the burn and a bulk's surplus below zero", () => {
    expect(dayDeficit({ ...base, phase: phase("maintenance") }).deficit).toBe(0);
    expect(dayDeficit({ ...base, phase: phase("bulk"), settings: { bulk: 250 } }).deficit).toBe(-250);
  });

  it("steps a reverse diet down from where it began, a week at a time", () => {
    const r = (date: string) => dayDeficit({ ...base, date, phase: phase("reverse", "2026-12-01"), deficitAtEntry: 800 });
    expect(r("2026-12-07")).toMatchObject({ deficit: 700, source: "reverse", reverseSteps: 1 });
    expect(r("2026-12-08")).toMatchObject({ deficit: 600, reverseSteps: 2 });
  });

  it("plans no deficit for a reverse diet whose start is unknown", () => {
    expect(dayDeficit({ ...base, phase: phase("reverse"), deficitAtEntry: 800 }).deficit).toBe(0);
  });
});

describe("deficitBeforeReverse", () => {
  const sqlReturning = (rows: unknown[]) => (async () => rows) as unknown as Parameters<typeof deficitBeforeReverse>[0];

  it("takes the deficit planned on the day before the reverse began", async () => {
    const p = { mode: "reverse" as const, since: "2026-12-01", previous: "aggressive" as const };
    expect(await deficitBeforeReverse(sqlReturning([{ deficit_used: 950 }]), p, {})).toBe(950);
  });

  it("falls back to the cut it followed, and is unknown after anything else", async () => {
    const none = sqlReturning([]);
    expect(await deficitBeforeReverse(none, { mode: "reverse", since: "2026-12-01", previous: "aggressive" }, { aggressive: 900 })).toBe(900);
    expect(await deficitBeforeReverse(none, { mode: "reverse", since: "2026-12-01", previous: "maintenance" }, {})).toBeNull();
    expect(await deficitBeforeReverse(none, { mode: "standard", since: null, previous: null }, {})).toBeNull();
  });
});

describe("readModeSettings", () => {
  const sqlReturning = (rows: unknown[]) => (async () => rows) as unknown as Parameters<typeof readModeSettings>[0];

  it("reads the standard cut's number from daily_deficit and the rest from mode_settings", async () => {
    const s = await readModeSettings(sqlReturning([{ daily_deficit: 800, mode_settings: { bulk: 300, reverse: 120 } }]));
    expect(s).toEqual({ standard: 800, bulk: 300, reverse: 120 });
  });

  it("leaves out a stored number the package would refuse, and reads a profile without the column", async () => {
    expect(await readModeSettings(sqlReturning([{ daily_deficit: 800, mode_settings: { bulk: 900 } }]))).toEqual({ standard: 800 });
    expect(await readModeSettings(sqlReturning([{ daily_deficit: null }]))).toEqual({});
  });
});
