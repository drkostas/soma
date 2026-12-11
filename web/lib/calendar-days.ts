/**
 * Arithmetic on calendar days written YYYY-MM-DD.
 *
 * Plain date arithmetic in UTC on purpose: these are the user's calendar days (from `todayAthlete`
 * or the device's zone), not instants, so constructing them as local dates would shift them across
 * a timezone boundary. `dayBack` came from the meal worker, where a meal said to be eaten
 * "yesterday" was written on the wrong day before it existed.
 */

/** The day `offset` days before `date` (after it when negative). A malformed date is returned as it is. */
export function dayBack(date: string, offset: number): string {
  if (!offset) return date;
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

/** Every day from `from` to `to`, both included, in order. Empty when `to` is before `from`. */
export function calendarDays(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  for (let t = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10)); t <= end; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
