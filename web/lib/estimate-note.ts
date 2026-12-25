import { isEstimate, type DaySource } from "@/lib/energy-reconcile";

/** "10 March", the way a sentence says a day. */
const inWords = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/**
 * One sentence or two under an average of days, when some of them are estimates (#891). It says how many, and names the last
 * weigh-in when a day after it is among them, because such a day borrows the rate of an older interval. Null when every
 * day was logged, so that the reader hears nothing about a number that needs no remark.
 */
export function estimateNote(days: { date: string; source: DaySource }[], lastWeighIn: string | null): string | null {
  const estimates = days.filter((d) => isEstimate(d.source));
  if (estimates.length === 0) return null;
  const because = "because not all food was logged";
  const count =
    days.length === 1 ? `This day is an estimate, ${because}.`
    : estimates.length === days.length ? `All ${days.length} days are estimates, ${because}.`
    : `${estimates.length} of the ${days.length} days ${estimates.length === 1 ? "is an estimate" : "are estimates"}, ${because}.`;
  if (!lastWeighIn || !estimates.some((d) => d.date > lastWeighIn)) return count;
  return `${count} The last weigh-in is from ${inWords(lastWeighIn)}, and a new one makes the average better.`;
}
