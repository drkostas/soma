/**
 * The sync start date on the Hevy-to-Garmin rule (`destinations.garmin.start_date`, #1279), read
 * and checked with hevy2garmin's own `parseStartDate`. Kept apart from garmin-upload-settings.ts,
 * which a client component imports, because this one needs the engine at runtime.
 */
import { parseStartDate } from "hevy2garmin";

/**
 * The saved start date as `YYYY-MM-DD`, or null (#1279). A value hevy2garmin's `parseStartDate`
 * cannot read means no start date, never "upload nothing".
 */
export function readStartDate(value: unknown): string | null {
  return parseStartDate(value) ? (value as string).trim() : null;
}

/**
 * A start date the Connections page sent: `YYYY-MM-DD`, or blank or null to clear it. A date in
 * the future is refused, since it would hold back every workout until then with nothing to show.
 */
export function parseStartDateInput(value: unknown, now: Date = new Date()): { startDate: string | null } | { error: string } {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return { startDate: null };
  }
  const d = parseStartDate(value);
  if (!d) return { error: "start_date must be a date written as YYYY-MM-DD" };
  if (d.getTime() > now.getTime()) return { error: "start_date cannot be in the future" };
  return { startDate: (value as string).trim() };
}
