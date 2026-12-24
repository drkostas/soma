/** The days, lines and goal line of the weight charts, on a time axis (soma#1443). Kept apart from
 *  the component so vitest covers it without React Native. */
export function dayTime(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
}

/** The weigh-ins of the last three months, as the website shows. */
export function lastThreeMonths<T extends { date: string }>(points: T[], today: Date): T[] {
  const from = new Date(today);
  from.setMonth(from.getMonth() - 3);
  return points.filter((p) => dayTime(p.date) >= from.getTime());
}

/** A line through `points`, read at each day of the axis, null outside its first and last day.
 *  A day the line has no point of its own on gets the value between its neighbours, so a day added
 *  by another series does not break it. */
export function lineOn<K extends string>(axis: string[], points: ({ date: string } & Record<K, number>)[], key: K): (number | null)[] {
  let k = 0;
  return axis.map((day) => {
    if (!points.length || day < points[0].date || day > points[points.length - 1].date) return null;
    while (k < points.length - 1 && points[k + 1].date <= day) k++;
    const a = points[k];
    const b = points[k + 1];
    if (!b || a.date === day) return a[key];
    return a[key] + (b[key] - a[key]) * ((dayTime(day) - dayTime(a.date)) / (dayTime(b.date) - dayTime(a.date)));
  });
}

type GoalPoint = { date: string; weight: number; bf: number };

/** The goal line from `from` on. A line that began earlier starts at `from` with the value it has on
 *  that day, and a line that ended before `from` is not drawn. */
export function goalLineFrom(line: GoalPoint[], from: string | null | undefined): GoalPoint[] {
  if (line.length < 2 || !from || line[0].date >= from) return line;
  const end = line[line.length - 1];
  if (end.date <= from) return [];
  const at = (key: "weight" | "bf") => lineOn([from], line, key)[0] as number;
  return [{ date: from, weight: at("weight"), bf: at("bf") }, end];
}
