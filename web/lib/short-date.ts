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

function parts(d: Date | string): { month: string; day: string; yy: string; year: number } {
  const date = typeof d === "string" ? new Date(d) : d;
  const p = Object.fromEntries(PARTS.formatToParts(date).map((x) => [x.type, x.value]));
  return { month: p.month, day: p.day, yy: String(p.year).slice(-2), year: Number(p.year) };
}

/** "Sep 17" */
export function monthDay(d: Date | string): string {
  const p = parts(d);
  return `${p.month} ${p.day}`;
}

/** "Sep 17, '26" */
export function monthDayYear(d: Date | string): string {
  const p = parts(d);
  return `${p.month} ${p.day}, '${p.yy}`;
}

/** "Sep '26" */
export function monthYear(d: Date | string): string {
  const p = parts(d);
  return `${p.month} '${p.yy}`;
}

/** "Sep 17" in the year of `now`, "Sep 17, '25" in any other. */
export function monthDayUnlessThisYear(d: Date | string, now: Date = new Date()): string {
  return parts(d).year === parts(now).year ? monthDay(d) : monthDayYear(d);
}

/** Whole metres with a fixed locale: 56.308 gives "56m", 1234.6 gives "1,235m". */
export function metres(m: number): string {
  return `${Math.round(m).toLocaleString("en-US")}m`;
}
