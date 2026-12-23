import { describe, it, expect } from "vitest";
import { runOutcome, resultLine, report, finishRun, type RunTally } from "../src/outcome";

const tally = (t: Partial<RunTally>): RunTally => ({ pushed: [], healed: [], issues: [], ...t });

/**
 * A run that forwarded an activity without its photo, and a run that could not sign in to Strava, both
 * used to end exactly like a run that forwarded everything. The outcome word keeps the three apart.
 */
describe("runOutcome", () => {
  it("is a success when nothing went wrong, with or without work", () => {
    expect(runOutcome(tally({}))).toBe("success");
    expect(runOutcome(tally({ pushed: ["Run->strava/1"] }))).toBe("success");
    expect(runOutcome(tally({ healed: ["77->strava/2"] }))).toBe("success");
  });

  it("is partial when an activity was forwarded without its photo", () => {
    const t = tally({ pushed: ["Upper->strava/1 NO_PHOTO"], issues: ["Upper: NO_PHOTO (no image)"] });
    expect(runOutcome(t)).toBe("partial");
  });

  it("is partial when one activity was forwarded and another was not", () => {
    const t = tally({ pushed: ["Run->strava/1"], issues: ["Ride: forward not seen in 12min"] });
    expect(runOutcome(t)).toBe("partial");
  });

  it("is partial when a photo was added and another could not be", () => {
    const t = tally({ healed: ["77->strava/2"], issues: ["photo for strava/3: timeout"] });
    expect(runOutcome(t)).toBe("partial");
  });

  it("is failed when the run had work and did none of it", () => {
    expect(runOutcome(tally({ issues: ["Strava login failed: captcha"] }))).toBe("failed");
    expect(runOutcome(tally({ issues: ["Run: forward not seen in 12min", "Ride: upload refused"] }))).toBe("failed");
  });
});

describe("resultLine", () => {
  it("puts the outcome word first", () => {
    expect(resultLine(tally({ pushed: ["Run->strava/1"] }))).toBe("RESULT: SUCCESS | PUSHED: Run->strava/1");
    expect(resultLine(tally({ pushed: ["Upper->strava/1 NO_PHOTO"], issues: ["Upper: NO_PHOTO (no image)"] })))
      .toBe("RESULT: PARTIAL | PUSHED: Upper->strava/1 NO_PHOTO | ISSUES: Upper: NO_PHOTO (no image)");
    expect(resultLine(tally({ issues: ["Strava web not configured"] }))).toBe("RESULT: FAILED | ISSUES: Strava web not configured");
  });

  it("keeps the order photo added, pushed, issues", () => {
    const t = tally({ healed: ["77->strava/2"], pushed: ["Run->strava/1", "Ride->strava/4"], issues: ["x"] });
    expect(resultLine(t)).toBe("RESULT: PARTIAL | PHOTO ADDED: 77->strava/2 | PUSHED: Run->strava/1 ;; Ride->strava/4 | ISSUES: x");
  });

  it("says there was nothing to do, in the caller's words when given", () => {
    expect(resultLine(tally({}))).toBe("RESULT: SUCCESS | nothing to push");
    expect(resultLine(tally({}), "nothing to push (all recent activities on Strava)"))
      .toBe("RESULT: SUCCESS | nothing to push (all recent activities on Strava)");
  });
});

describe("report", () => {
  it("ends a successful run with exit code 0 and no annotation", () => {
    expect(report(tally({ pushed: ["Run->strava/1"] }))).toEqual({ lines: ["RESULT: SUCCESS | PUSHED: Run->strava/1"], exitCode: 0 });
  });

  it("keeps a partial run green and names what is missing in a warning", () => {
    const r = report(tally({ pushed: ["Upper->strava/1 NO_PHOTO"], issues: ["Upper: NO_PHOTO (no image)"] }));
    expect(r.exitCode).toBe(0);
    expect(r.lines[1]).toBe("::warning title=Strava bridge run was partial::Upper: NO_PHOTO (no image)");
  });

  it("ends a failed run with exit code 1 and an error", () => {
    const r = report(tally({ issues: ["Strava login failed: captcha"] }));
    expect(r.exitCode).toBe(1);
    expect(r.lines).toEqual([
      "RESULT: FAILED | ISSUES: Strava login failed: captcha",
      "::error title=Strava bridge run failed::Strava login failed: captcha",
    ]);
  });

  it("keeps an annotation on one line when an issue holds a line break", () => {
    const r = report(tally({ issues: ["Run: page crashed\nat step 3"] }));
    expect(r.lines[1]).toBe("::error title=Strava bridge run failed::Run: page crashed at step 3");
  });
});

describe("finishRun", () => {
  const end = () => {
    const lines: string[] = [];
    const proc: { exitCode?: number | string | null } = {};
    return { lines, proc, log: (line: string) => { lines.push(line); } };
  };

  it("prints the result and leaves the exit code alone when the run succeeded", () => {
    const e = end();
    expect(finishRun(tally({}), "nothing to push (all recent activities on Strava)", e)).toBe("success");
    expect(e.lines).toEqual(["RESULT: SUCCESS | nothing to push (all recent activities on Strava)"]);
    expect(e.proc.exitCode).toBeUndefined();
  });

  it("leaves the exit code alone for a partial run", () => {
    const e = end();
    expect(finishRun(tally({ pushed: ["Upper->strava/1 NO_PHOTO"], issues: ["Upper: NO_PHOTO (no image)"] }), undefined, e)).toBe("partial");
    expect(e.lines).toHaveLength(2);
    expect(e.proc.exitCode).toBeUndefined();
  });

  it("sets a failing exit code when the run failed", () => {
    const e = end();
    expect(finishRun(tally({ issues: ["Strava login failed: captcha"] }), undefined, e)).toBe("failed");
    expect(e.lines[0]).toBe("RESULT: FAILED | ISSUES: Strava login failed: captcha");
    expect(e.proc.exitCode).toBe(1);
  });
});
