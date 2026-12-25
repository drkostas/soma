/**
 * The predicted weight of the trajectory page: a straight line through the weigh-ins of the last 30
 * days, with a mild bend.
 *
 * A bend grows with the square of the days, so a small one is harmless for some weeks and wild over a
 * year. The line is drawn for up to a year, so the bend acts for BEND_DAYS days and changes the weight
 * by at most BEND_LIMIT_KG. After that the line goes on straight, at the measured rate.
 */
export const BEND_LIMIT_KG = 2;
export const BEND_DAYS = 100;
/** How far ahead the line is drawn when it does not reach the target before. */
export const PREDICTION_DAYS = 365;

/** Keeps a fitted bend (kg per day squared) within BEND_LIMIT_KG after BEND_DAYS days. */
export function limitBend(bend: number): number {
  const most = BEND_LIMIT_KG / BEND_DAYS ** 2;
  return Math.max(-most, Math.min(most, bend));
}

/** The weight `day` days after the last weigh-in, from its weight, the kilograms a day and the bend. */
export function predictedWeight(line: { anchor: number; perDay: number; bend: number }, day: number): number {
  return line.anchor + line.perDay * day + line.bend * Math.min(day, BEND_DAYS) ** 2;
}
