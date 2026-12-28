/**
 * Short dates that read the same wherever they are formatted (#1312).
 *
 * `toLocaleDateString("en-US", { year: "2-digit", ... })` depends on the runtime's locale data:
 * Node 26 (ICU 79) prints "Sep 17, ’26" and Chrome prints "Sep 17, 26". A page rendered on the
 * server and again in the browser then has two texts, and React throws the server HTML away. These
 * take the month, day and year as parts and join them with fixed separators, so every runtime
 * prints "Sep 17, '26" and "Sep '26" (the look chart-utils documented as "Mar '25").
 */
const PARTS = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const UTC_PARTS = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * The date of a text that names a day or a moment, for writing it in the zone of the device.
 *
 * JavaScript reads "2026-09-17" as midnight in UTC, which is still the 16th for a visitor in America, so
 * such a day is read as midnight on the device. A text with a time in it is read as it stands.
 */
export function localDate(value: Date | string | number): Date {
  return new Date(typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00` : value);
}

/** Without a zone it is the one of the device. A component that draws on the server gives `useVisitorZone()`. */
type Zone = "UTC" | undefined;

function parts(d: Date | string, zone?: Zone): { month: string; day: string; yy: string; year: number } {
  // Garmin writes the time of the watch without a zone. Such a time is read in the zone it is written in,
  // so that it stays the same day for everybody.
  const wallClock = typeof d === "string" && /^\d{4}-\d\d-\d\d[T ][\d:.]+$/.test(d);
  const date = typeof d === "string" ? (zone ? new Date(wallClock ? `${d.replace(" ", "T")}Z` : d) : localDate(d)) : d;
  const p = Object.fromEntries((zone ? UTC_PARTS : PARTS).formatToParts(date).map((x) => [x.type, x.value]));
  return { month: p.month, day: p.day, yy: String(p.year).slice(-2), year: Number(p.year) };
}

/** "Sep 17" */
export function monthDay(d: Date | string, zone?: Zone): string {
  const p = parts(d, zone);
  return `${p.month} ${p.day}`;
}

/** "Sep 17, '26" */
export function monthDayYear(d: Date | string, zone?: Zone): string {
  const p = parts(d, zone);
  return `${p.month} ${p.day}, '${p.yy}`;
}

/** "Sep '26" */
export function monthYear(d: Date | string): string {
  const p = parts(d);
  return `${p.month} '${p.yy}`;
}

/** "Sep 17" in the year of `now`, "Sep 17, '25" in any other. */
export function monthDayUnlessThisYear(d: Date | string, now: Date = new Date(), zone?: Zone): string {
  return parts(d, zone).year === parts(now, zone).year ? monthDay(d, zone) : monthDayYear(d, zone);
}

/**
 * "Today", "Yesterday", "3d ago", and from a week on "Sep 17".
 *
 * Calendar days, not spans of 24 hours. A session of the evening before is "Yesterday" the next
 * morning, and one at a later hour of the same day is "Today" and never "-1d ago".
 */
export function dayLabel(d: Date | string, now: Date = new Date()): string {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  // Rounded, because a day on which the clocks change has 23 or 25 hours.
  const days = Math.round((midnight(now) - midnight(localDate(d))) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return days < 7 ? `${days}d ago` : monthDay(d);
}

/** Whole metres with a fixed locale: 56.308 gives "56m", 1234.6 gives "1,235m". */
export function metres(m: number): string {
  return `${Math.round(m).toLocaleString("en-US")}m`;
}
