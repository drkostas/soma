/** Places dates on a time axis, says where the goal line begins (#1455) and cuts it to the part a chart shows (#1443). */
const DAY_MS = 86400000;

/** Noon UTC of a calendar day, so a day has the same place in every time zone. */
export function dayTime(date: string): number {
  return Date.parse(`${date.slice(0, 10)}T12:00:00Z`);
}

export function timeDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/** `count` days spread evenly from the first to the last, each day once. */
export function timeTicks(from: number, to: number, count: number): number[] {
  const days = Math.round((to - from) / DAY_MS);
  const steps = Math.max(1, Math.min(count - 1, days));
  return [...new Set(Array.from({ length: steps + 1 }, (_, i) => from + Math.round((days * i) / steps) * DAY_MS))];
}

/**
 * The goal line from `from` on. A line that began earlier starts at `from` with the value it has on
 * that day, and a line that ended before `from` is not drawn.
 */
export function goalLineFrom<T extends { date: string; weight: number; bf: number }>(
  line: T[],
  from: string | null | undefined,
): { date: string; weight: number; bf: number }[] {
  if (line.length < 2 || !from) return line;
  const [start, end] = [line[0], line[line.length - 1]];
  if (start.date >= from) return line;
  if (end.date <= from) return [];
  const part = (dayTime(from) - dayTime(start.date)) / (dayTime(end.date) - dayTime(start.date));
  const at = (a: number, b: number) => Math.round((a + (b - a) * part) * 10) / 10;
  return [{ date: from, weight: at(start.weight, end.weight), bf: at(start.bf, end.bf) }, end];
}

/**
 * The day the goal line begins: the day the goal was last changed or the day the present phase began,
 * whichever is later. When neither is known, the start of the present stretch of counted days, and
 * without one the first tracked day. A line from the first tracked day says nothing to a person who
 * has tracked for a year, because it ended months before the chart begins.
 */
export function goalStartDay(
  days: { goalSetOn?: string | null; phaseSince?: string | null; stretchSince?: string | null; firstTracked?: string | null },
  today: string,
): string {
  const known = [days.goalSetOn, days.phaseSince].filter((d): d is string => Boolean(d) && d! <= today).sort();
  return known.at(-1) ?? days.stretchSince ?? days.firstTracked ?? today;
}
