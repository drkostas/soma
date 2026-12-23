/**
 * What one bridge run achieved, in one word.
 *
 * A run used to end the same way whether it forwarded everything, forwarded an activity without its
 * photo, or could not sign in to Strava at all: it printed a line and exited 0, so the workflow run read
 * as a success in all three cases. Anything that watches the run's conclusion then took a run that did
 * nothing for a run that did everything.
 *
 *   success  nothing went wrong. Every activity the run set out to forward reached Strava with its photo
 *            and every stored picture owed to an earlier activity was added. A run with nothing to do is
 *            a success too.
 *   partial  the run did part of its work and something is missing. The result line names what.
 *   failed   the run had work to do and did none of it.
 */
export type Outcome = "success" | "partial" | "failed";

export interface RunTally {
  /** Activities forwarded to Strava in this run, as `name->strava/id`, with ` NO_PHOTO` when the photo did not land. */
  pushed: string[];
  /** Earlier activities that got their missing photo in this run, as `garminId->strava/id`. */
  healed: string[];
  /** Everything that went wrong or is missing, one entry for each. */
  issues: string[];
}

export function runOutcome(t: RunTally): Outcome {
  if (!t.issues.length) return "success";
  return t.pushed.length || t.healed.length ? "partial" : "failed";
}

/** The run's one-line result: the outcome word first, then what was done and what is missing. */
export function resultLine(t: RunTally, nothingToDo = "nothing to push"): string {
  const parts: string[] = [];
  if (t.healed.length) parts.push("PHOTO ADDED: " + t.healed.join(" ;; "));
  if (t.pushed.length) parts.push("PUSHED: " + t.pushed.join(" ;; "));
  if (t.issues.length) parts.push("ISSUES: " + t.issues.join(" ;; "));
  return `RESULT: ${runOutcome(t).toUpperCase()} | ${parts.length ? parts.join(" | ") : nothingToDo}`;
}

/**
 * The lines to print for a run, and the exit code it ends with.
 *
 * A partial run stays green and carries a warning annotation that names what is missing, so it shows on
 * the run's page without opening the log. A failed run carries an error annotation and exits 1, so the
 * workflow run fails and is not counted as a success by anything that reads its conclusion.
 */
export function report(t: RunTally, nothingToDo?: string): { lines: string[]; exitCode: 0 | 1 } {
  const outcome = runOutcome(t);
  const lines = [resultLine(t, nothingToDo)];
  // An annotation is one line, so a line break inside an issue would cut it short.
  const what = t.issues.join(" ;; ").replace(/[\r\n]+/g, " ");
  if (outcome === "partial") lines.push(`::warning title=Strava bridge run was partial::${what}`);
  if (outcome === "failed") lines.push(`::error title=Strava bridge run failed::${what}`);
  return { lines, exitCode: outcome === "failed" ? 1 : 0 };
}

/** Where a run's result goes: the log it is printed to, and the process whose exit code it sets. */
export interface RunEnd {
  log: (line: string) => void;
  proc: { exitCode?: number | string | null };
}

/** Print a run's result and make a failed run end with a failing exit code. Returns the outcome. */
export function finishRun(t: RunTally, nothingToDo?: string, end: RunEnd = { log: console.log, proc: process }): Outcome {
  const { lines, exitCode } = report(t, nothingToDo);
  for (const line of lines) end.log(line);
  if (exitCode) end.proc.exitCode = exitCode;
  return runOutcome(t);
}
