/**
 * The colour of a day's deficit in the nutrition trend (#1339).
 *
 * The rule is macro-engine-core's `deficitColor`, the one the web's trend table uses, so the app
 * and the web cannot disagree about a day. The package answers a verdict (reached the goal, a
 * deficit short of it, more eaten than burned) and the app keeps its own shade for each, as the
 * web keeps its own.
 *
 * The plan route's deficit is ate minus burn, negative when in deficit. The package takes the
 * deficit reached, burn minus ate, so the sign is turned here.
 *
 * It lives in a lib rather than in the screen because vitest cannot parse `react-native`, so
 * anything inside a screen file is untestable here.
 */
import { deficitColor } from "macro-engine-core";

/** A day the package gives no verdict for: exactly level, or no deficit goal to measure against. */
export const DEFICIT_MUTED = "#8a97a3";

/** The app's shade for each of the package's verdicts. */
export const DEFICIT_SHADE: Record<string, string> = {
  "text-success": "#6ad4a0",
  "text-warning": "#e0a458",
  "text-danger": "#e06060",
};

export function deficitTone(deficit: number, goalPerDay: number): string {
  return DEFICIT_SHADE[deficitColor(-deficit, goalPerDay)] ?? DEFICIT_MUTED;
}
