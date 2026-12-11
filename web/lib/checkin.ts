/**
 * The morning check-in (soma#1291), from macro-engine-core's subjective and sleep functions.
 *
 * Every morning: four answers from 1 (best) to 7 (worst) for fatigue, sleep, stress and soreness
 * (the Hooper index, `computeHooperScore`), compared with the person's own last 28 check-ins
 * (`computeHooperAlert`, which needs 14 of them before it says anything), and how hard the day
 * before's training felt, 0 to 10. The week's training strain is effort times minutes per day
 * (`sessionStrain`, `computeWeeklyStrain`), with the minutes from Garmin's activities (Hevy's
 * workouts reach Garmin through hevy2garmin, so Garmin alone counts each session once).
 *
 * ⛔ A training day with no effort given is UNKNOWN, NOT ZERO. The week's strain is given only when
 * every training day of the 7 has an effort; otherwise the card says how many are missing.
 *
 * The sleep score (`classifySleepQuality`) is display only, by the standing rule that sleep does not
 * change goals. The PHQ-2 and SCOFF screening is offered once every `SCREENING_INTERVAL_DAYS` days
 * (`screeningDue`), by the user's choice of 11 Dec 2026, and a skip counts as offered.
 */
import {
  classifySleepQuality,
  computeHooperAlert,
  computeHooperScore,
  computeWeeklyStrain,
  phq2Score,
  scoffScore,
  SCREENING_INTERVAL_DAYS,
  screeningDue,
  sessionStrain,
  type HooperAlert,
  type HooperScore,
  type WeeklyStrain,
} from "macro-engine-core";
import type { QueryFn } from "./db";
import { orEmptyIfMissing } from "./missing-relation";
import { calendarDays, dayBack } from "./calendar-days";

export interface HooperAnswers {
  fatigue: number;
  sleep: number;
  stress: number;
  soreness: number;
}

export interface StrainDay {
  date: string;
  /** Garmin's activity minutes on the day. */
  minutes: number;
  /** The effort given for the day, 0 to 10, or null when none was given. */
  rpe: number | null;
}

export interface WeekStrain {
  days: StrainDay[];
  trainingDays: number;
  /** Training days with an effort given. */
  rated: number;
  /** Null unless every training day has an effort. */
  strain: WeeklyStrain | null;
}

export interface CheckinDay {
  date: string;
  answers: HooperAnswers | null;
  score: HooperScore | null;
  /** Against the last 28 check-ins before the day; null without the day's answers. */
  alert: HooperAlert | null;
  /** Check-ins before the day, of the 14 the alert needs. */
  historyDays: number;
  /** 0 to 100 from the night's Garmin sleep, null when Garmin has no full night. */
  sleepScore: number | null;
  /** The day before, which the effort question is about. */
  yesterday: StrainDay;
  /** The 7 days before the day. */
  week: WeekStrain;
  screening: { due: boolean; lastOfferedOn: string | null; intervalDays: number };
}

const HISTORY_DAYS = 28;
const ROUTE = "nutrition/checkin";

function isAnswer(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 7;
}

/** Checks a check-in. The effort is optional, a whole number from 0 to 10. */
export function parseCheckinInput(
  body: unknown,
): { ok: true; value: { answers: HooperAnswers; rpe: number | null } } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  for (const k of ["fatigue", "sleep", "stress", "soreness"] as const) {
    if (!isAnswer(b[k])) return { ok: false, error: `${k} must be a whole number from 1 to 7` };
  }
  let rpe: number | null = null;
  if (b.rpe !== undefined && b.rpe !== null) {
    if (!Number.isInteger(b.rpe) || (b.rpe as number) < 0 || (b.rpe as number) > 10) {
      return { ok: false, error: "rpe must be a whole number from 0 to 10" };
    }
    rpe = b.rpe as number;
  }
  return {
    ok: true,
    value: {
      answers: { fatigue: b.fatigue as number, sleep: b.sleep as number, stress: b.stress as number, soreness: b.soreness as number },
      rpe,
    },
  };
}

/** Pure: the week's strain, or why there is none. */
export function weekStrain(days: StrainDay[]): WeekStrain {
  const training = days.filter((d) => d.minutes > 0);
  const rated = training.filter((d) => d.rpe !== null).length;
  const strain =
    rated === training.length
      ? computeWeeklyStrain(days.map((d) => (d.minutes > 0 ? sessionStrain(d.rpe as number, d.minutes) : 0)))
      : null;
  return { days, trainingDays: training.length, rated, strain };
}

/** Pure: the night's sleep score, null without a full night and Garmin's own score. */
export function sleepScore(row: { total: number | null; deep: number | null; garmin: number | null } | null): number | null {
  if (!row || row.total === null || row.total <= 0 || row.garmin === null) return null;
  return Math.round(classifySleepQuality(row.total, row.deep ?? 0, row.garmin));
}

export interface ScreeningAnswers {
  littleInterest: number;
  feelingDown: number;
  scoff: { sickAfterFull: boolean; worryControl: boolean; oneStone3mo: boolean; fatWhenThin: boolean; foodDominates: boolean };
}

const SCOFF_KEYS = ["sickAfterFull", "worryControl", "oneStone3mo", "fatWhenThin", "foodDominates"] as const;

/** Checks a screening: either `{ skipped: true }` or every answer. */
export function parseScreeningInput(
  body: unknown,
): { ok: true; value: { skipped: true } | ({ skipped: false } & ScreeningAnswers) } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.skipped === true) return { ok: true, value: { skipped: true } };
  const phq = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3;
  if (!phq(b.little_interest) || !phq(b.feeling_down)) {
    return { ok: false, error: "little_interest and feeling_down must be whole numbers from 0 to 3" };
  }
  const s = (b.scoff ?? {}) as Record<string, unknown>;
  for (const k of SCOFF_KEYS) {
    if (typeof s[k] !== "boolean") return { ok: false, error: `scoff.${k} must be true or false` };
  }
  return {
    ok: true,
    value: {
      skipped: false,
      littleInterest: b.little_interest as number,
      feelingDown: b.feeling_down as number,
      scoff: Object.fromEntries(SCOFF_KEYS.map((k) => [k, s[k] as boolean])) as ScreeningAnswers["scoff"],
    },
  };
}

/** Garmin's activity minutes for each day from `from` to `to`. A day with no activity is 0. */
async function activityMinutes(sql: QueryFn, from: string, to: string): Promise<Map<string, number>> {
  const rows = (await sql`
    SELECT (raw_json->>'startTimeLocal')::date::text AS day,
           COALESCE(SUM((raw_json->>'duration')::float), 0) / 60.0 AS minutes
    FROM garmin_activity_raw
    WHERE endpoint_name = 'summary'
      AND (raw_json->>'startTimeLocal')::date BETWEEN ${from}::date AND ${to}::date
    GROUP BY 1
  `) as Record<string, unknown>[];
  return new Map(rows.map((r) => [String(r.day), Math.round(Number(r.minutes) || 0)]));
}

export async function readCheckinDay(sql: QueryFn, date: string): Promise<CheckinDay> {
  const weekFrom = dayBack(date, 7);
  const yesterday = dayBack(date, 1);
  const [todayRows, historyRows, minutes, efforts, sleepRows, screeningRows] = await Promise.all([
    orEmptyIfMissing(ROUTE, sql`SELECT fatigue, sleep, stress, soreness FROM morning_checkin WHERE date = ${date}::date`, []),
    orEmptyIfMissing(
      ROUTE,
      sql`
        SELECT fatigue + sleep + stress + soreness AS total FROM morning_checkin
        WHERE date < ${date}::date ORDER BY date DESC LIMIT ${HISTORY_DAYS}
      `,
      [],
    ),
    activityMinutes(sql, weekFrom, yesterday),
    orEmptyIfMissing(ROUTE, sql`SELECT date::text AS date, rpe FROM training_effort WHERE date BETWEEN ${weekFrom}::date AND ${yesterday}::date`, []),
    sql`SELECT total_sleep_seconds, deep_sleep_seconds, sleep_score FROM sleep_detail WHERE date = ${date}::date`,
    // null when the table is missing, so a database without it is never offered the screening.
    orEmptyIfMissing<Record<string, unknown>[] | null>(ROUTE, sql`SELECT MAX(offered_on)::text AS last FROM screening_log`, null),
  ]);
  const t = (todayRows as Record<string, unknown>[])[0];
  const answers: HooperAnswers | null = t
    ? { fatigue: Number(t.fatigue), sleep: Number(t.sleep), stress: Number(t.stress), soreness: Number(t.soreness) }
    : null;
  // The package reads history oldest first and keeps the last 28.
  const history = (historyRows as Record<string, unknown>[]).map((r) => Number(r.total)).reverse();
  const score = answers ? computeHooperScore(answers) : null;
  const effortBy = new Map((efforts as Record<string, unknown>[]).map((r) => [String(r.date), Number(r.rpe)]));
  const days: StrainDay[] = calendarDays(weekFrom, yesterday).map((d) => ({
    date: d,
    minutes: minutes.get(d) ?? 0,
    rpe: effortBy.has(d) ? (effortBy.get(d) as number) : null,
  }));
  const s = (sleepRows as Record<string, unknown>[])[0];
  const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const last = screeningRows?.[0]?.last;
  const lastOfferedOn = last === null || last === undefined ? null : String(last);
  return {
    date,
    answers,
    score,
    alert: score ? computeHooperAlert(score.total, history) : null,
    historyDays: history.length,
    sleepScore: sleepScore(s ? { total: num(s.total_sleep_seconds), deep: num(s.deep_sleep_seconds), garmin: num(s.sleep_score) } : null),
    yesterday: days[days.length - 1],
    week: weekStrain(days),
    screening: {
      due: screeningRows !== null && screeningDue(lastOfferedOn, date),
      lastOfferedOn,
      intervalDays: SCREENING_INTERVAL_DAYS,
    },
  };
}

/** Saves the morning's answers, and the day before's effort when given. */
export async function saveCheckin(sql: QueryFn, date: string, answers: HooperAnswers, rpe: number | null): Promise<void> {
  await sql`
    INSERT INTO morning_checkin (date, fatigue, sleep, stress, soreness)
    VALUES (${date}::date, ${answers.fatigue}, ${answers.sleep}, ${answers.stress}, ${answers.soreness})
    ON CONFLICT (date) DO UPDATE SET fatigue = EXCLUDED.fatigue, sleep = EXCLUDED.sleep,
      stress = EXCLUDED.stress, soreness = EXCLUDED.soreness, recorded_at = now()
  `;
  if (rpe !== null) {
    await sql`
      INSERT INTO training_effort (date, rpe) VALUES (${dayBack(date, 1)}::date, ${rpe})
      ON CONFLICT (date) DO UPDATE SET rpe = EXCLUDED.rpe, recorded_at = now()
    `;
  }
}

export interface ScreeningResult {
  skipped: boolean;
  phq2: { score: number; triggersPhq9: boolean } | null;
  scoff: { score: number; flagged: boolean } | null;
}

/** Records the screening offered on `date`, answered or skipped, and scores the answers. */
export async function saveScreening(
  sql: QueryFn,
  date: string,
  input: { skipped: true } | ({ skipped: false } & ScreeningAnswers),
): Promise<ScreeningResult> {
  if (input.skipped) {
    await sql`INSERT INTO screening_log (offered_on, skipped) VALUES (${date}::date, true)`;
    return { skipped: true, phq2: null, scoff: null };
  }
  await sql`
    INSERT INTO screening_log (offered_on, skipped, phq2_little_interest, phq2_feeling_down, scoff)
    VALUES (${date}::date, false, ${input.littleInterest}, ${input.feelingDown}, ${JSON.stringify(input.scoff)}::jsonb)
  `;
  return { skipped: false, phq2: phq2Score(input.littleInterest, input.feelingDown), scoff: scoffScore(input.scoff) };
}
