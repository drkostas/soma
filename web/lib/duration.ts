/**
 * The two duration spellings soma prints that banister's durationStr does not. Both split the
 * time through banister, which rounds the total to the minute first, so neither can print "60".
 */
import { durationParts, durationStr, timeStr } from "banister";

/** A planned workout step's length in minutes: "30s", "45min", "1h5m", or "1h" on the hour. */
export function stepDurationStr(minutes: number): string {
  const sec = Math.round(minutes * 60);
  if (sec < 60) return `${sec}s`;
  const { h, m } = durationParts(sec);
  if (h === 0) return `${m}min`;
  return m > 0 ? `${h}h${m}m` : `${h}h`;
}

/** A recorded time as a clock ("39:58") under an hour, and as "1h 23m" from the hour on. */
export function clockOrDurationStr(seconds: number): string {
  const t = Math.round(seconds);
  return t >= 3600 ? durationStr(t, { round: "down" }) : timeStr(t);
}
