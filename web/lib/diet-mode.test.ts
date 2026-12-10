import { describe, it, expect } from "vitest";
import { isMode, modeOn, modeOptions, modeState, type ModeChange } from "./diet-mode";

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
