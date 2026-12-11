/**
 * Small pieces of wording the phase 6 nutrition cards share (#1344). Each web card writes its own
 * copy of these; here they live once, free of React, so a test can hold them.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The short name of a month, 1 to 12. */
export function monthName(month: number): string {
  return MONTHS[month - 1] ?? "";
}

/** "11 Dec" from "2026-12-11", read as a calendar date so the time zone cannot move it. */
export function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${monthName(Number(iso.slice(5, 7)))}`;
}

/** "11 Dec 2026" from "2026-12-11". */
export function dayMonthYear(iso: string): string {
  return `${dayMonth(iso)} ${iso.slice(0, 4)}`;
}

/** "1,500" from 1500, the same as the web's toLocaleString() in English, whatever the phone's locale. */
export function thousands(n: number): string {
  const sign = n < 0 ? "-" : "";
  const [whole, frac] = String(Math.abs(n)).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}${frac ? `.${frac}` : ""}`;
}

/** "1.8 g per kg (140 g)", or without the grams when there is no weight to work them out. */
export function perKgText(perKg: number, grams: number | null): string {
  return `${perKg} g per kg${grams !== null ? ` (${grams} g)` : ""}`;
}

/** "1 day" or "3 days". */
export function days(n: number): string {
  return `${n} day${n === 1 ? "" : "s"}`;
}
