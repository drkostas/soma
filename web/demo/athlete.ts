/**
 * The demo's athlete: an invented person whose every run, night, gym session and meal is a fixed
 * function of the calendar date.
 *
 * ⭐ THE DATE IS THE ONLY INPUT, AND THAT IS WHAT KEEPS THE DEMO CURRENT. The demo used to hold one
 * dataset that a weekly job slid forward, so its newest day was up to ten days old and the tables a
 * new feature added stayed missing. Here a day always gets the same values however often the
 * database is built, so a build on the next day adds that day and changes nothing before it.
 *
 * Long trends are periodic (a race every ten weeks, a cut of half a year and then a bulk), so the
 * athlete never drifts to an impossible weight or pace.
 *
 * Nothing here is anybody's data. No clock and no database are read; build.mts does that.
 */
import { allPaces, generatePlan, timeFromVdot, HM_M, type PlanDay, type TrainingPlan } from "banister";

export const HISTORY_DAYS = 730;
export const HEIGHT_CM = 180;
export const BIRTH_YEAR = 1994;
export const GOAL_SECONDS = 5700;
const DAY_MS = 86_400_000;

export const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const isoDay = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const shiftDay = (iso: string, by: number): string => isoDay(dayNumber(iso) + by);
/** 0 is Monday. 1970-01-01 was a Thursday. */
export const weekday = (iso: string): number => (((dayNumber(iso) + 3) % 7) + 7) % 7;
const mod = (a: number, b: number): number => ((a % b) + b) % b;
const round = (x: number, digits = 0): number => Number(x.toFixed(digits));

/** A number in [0, 1) that depends only on its key. */
export function chance(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), h | 1);
  h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
}
/** Roughly normal, mean 0 and standard deviation 1, and never past 3. */
function noise(key: string): number {
  return (chance(`${key}:a`) + chance(`${key}:b`) + chance(`${key}:c`) + chance(`${key}:d`) - 2) * Math.sqrt(3);
}
const pick = <T>(list: readonly T[], key: string): T => list[Math.floor(chance(key) * list.length)];

// ── Fitness, races and the plan ─────────────────────────────────────────────

const RACE_ANCHOR = dayNumber("2027-01-24"); // a Sunday
export const RACE_EVERY_DAYS = 70;

/** The race this day trains for: the next one, or the day's own. */
export const raceFor = (iso: string): string =>
  isoDay(dayNumber(iso) + mod(RACE_ANCHOR - dayNumber(iso), RACE_EVERY_DAYS));

/** Running fitness (VDOT): one rise and fall a year, with a small build inside each race block. */
export function fitness(iso: string): number {
  const n = dayNumber(iso);
  const block = 1 - mod(RACE_ANCHOR - n, RACE_EVERY_DAYS) / RACE_EVERY_DAYS;
  return 45.6 + 1.3 * Math.sin((2 * Math.PI * (n - RACE_ANCHOR + 60)) / 364) + 1.6 * block;
}

const plans = new Map<string, TrainingPlan>();

/**
 * The ten-week plan that ends on `raceDate`: soma's own generator for the last five weeks, and
 * before them the same five weeks without a race, as the base.
 */
export function planFor(raceDate: string): TrainingPlan {
  const known = plans.get(raceDate);
  if (known) return known;
  const vdot = Math.round(fitness(raceDate));
  const build = generatePlan(raceDate, 21.1, GOAL_SECONDS, vdot);
  const base = generatePlan(shiftDay(raceDate, -35), 21.1, GOAL_SECONDS, vdot);
  const template = base.days.find((d) => d.run_title === "Easy Long Run") ?? base.days[5];
  const baseDays: PlanDay[] = base.days.map((d) =>
    d.run_type === "race" ? { ...template, day_date: d.day_date, week_number: d.week_number, day_of_week: d.day_of_week } : d);
  const plan: TrainingPlan = {
    ...build,
    plan_name: "Half marathon",
    days: [...baseDays, ...build.days.map((d) => ({ ...d, week_number: d.week_number + 5 }))],
  };
  plans.set(raceDate, plan);
  return plan;
}

const planDay = (iso: string): PlanDay | null => planFor(raceFor(iso)).days.find((d) => d.day_date === iso) ?? null;

export interface Run {
  id: number;
  date: string;
  kind: string;
  name: string;
  start: string;
  distanceM: number;
  durationS: number;
  avgHr: number;
  maxHr: number;
  load: number;
  kcal: number;
  elevationM: number;
  tempF: number;
  sky: string;
}

const RUN_NAMES: Record<string, string> = {
  easy: "Easy Run", tempo: "Tempo Run", intervals: "Interval Session", long: "Long Run", race: "Half Marathon",
};
/** Average heart rate, and training load for each minute. */
const EFFORT: Record<string, { hr: number; load: number }> = {
  easy: { hr: 139, load: 1.5 }, long: { hr: 146, load: 2 }, tempo: { hr: 160, load: 3 },
  intervals: { hr: 162, load: 3.3 }, race: { hr: 174, load: 3.6 },
};

/** Every activity gets a number in the range Garmin uses, from its day. */
const activityId = (iso: string, slot: number): number => 20_000_000_000 + dayNumber(iso) * 10 + slot;

/** The run of a day, or null: a rest day, or a session that was skipped. */
export function runOn(iso: string): Run | null {
  const day = planDay(iso);
  if (!day || day.run_type === "rest" || !day.target_distance_km) return null;
  const kind = day.run_type ?? "easy";
  const skipped = chance(`skip:${iso}`);
  if (kind !== "race" && skipped < (day.run_title === "Rest or Easy" ? 0.55 : 0.07)) return null;
  const effort = EFFORT[kind] ?? EFFORT.easy;
  const vdot = fitness(iso);
  const distanceKm = kind === "race" ? HM_M / 1000 : day.target_distance_km * (1 + 0.03 * noise(`km:${iso}`));
  const paces = allPaces(vdot);
  const paceS =
    kind === "race" ? timeFromVdot(vdot, HM_M) / (HM_M / 1000)
      // A quality day holds its warm-up and recoveries too, so its average is well below the target pace.
      : kind === "tempo" ? paces.T[0] * 1.09
        : kind === "intervals" ? paces.I[0] * 1.2
          : (paces.E[0] + paces.E[1]) / 2;
  const durationS = distanceKm * paceS * (kind === "race" ? 1 : 1 + 0.018 * noise(`pace:${iso}`));
  const avgHr = Math.round(effort.hr + (kind === "race" ? 1 : 3) * noise(`hr:${iso}`));
  const season = Math.cos((2 * Math.PI * (dayNumber(iso) - dayNumber("2026-07-20"))) / 365.25);
  const minute = Math.floor(chance(`min:${iso}`) * 50);
  return {
    id: activityId(iso, 1), date: iso, kind, name: RUN_NAMES[kind] ?? "Run",
    start: `${iso} ${kind === "race" ? "09" : "07"}:${String(minute).padStart(2, "0")}:00`,
    distanceM: round(distanceKm * 1000, 1), durationS: round(durationS, 1), avgHr,
    maxHr: Math.min(189, avgHr + Math.round(kind === "easy" ? 14 : 18 + 3 * chance(`max:${iso}`))),
    load: round((durationS / 60) * effort.load * (1 + 0.05 * noise(`load:${iso}`)), 1),
    kcal: Math.round(distanceKm * weightTrend(iso)),
    elevationM: Math.round(distanceKm * (4 + 6 * chance(`hill:${iso}`))),
    tempF: Math.round(56 + 21 * season + 6 * noise(`temp:${iso}`)),
    sky: pick(["Clear", "Partly Cloudy", "Cloudy", "Light Rain", "Fair"], `sky:${iso}`),
  };
}

/** The race results a person would enter by hand: one for each race already run. */
export function raceResults(from: string, to: string): Array<{ race_date: string; distance_m: number; time_seconds: number; name: string }> {
  const out = [];
  for (let d = raceFor(from); d <= to; d = shiftDay(d, RACE_EVERY_DAYS)) {
    const run = runOn(d);
    if (run) out.push({ race_date: d, distance_m: HM_M, time_seconds: Math.round(run.durationS), name: "Demo half marathon" });
  }
  return out;
}

/** The other sports, so that Activities has more than runs. */
export interface OtherActivity { id: number; date: string; type: string; name: string; start: string; distanceM: number; durationS: number; avgHr: number; kcal: number; elevationM: number; maxSpeed: number }
export function otherActivityOn(iso: string): OtherActivity | null {
  const dow = weekday(iso);
  const roll = chance(`other:${iso}`);
  const type = dow === 2 && roll < 0.35 ? "lap_swimming" : dow === 6 && roll < 0.3 ? "cycling" : dow === 6 && roll < 0.42 ? "hiking" : dow === 4 && roll < 0.2 ? "walking" : null;
  if (!type) return null;
  const spec = {
    lap_swimming: { name: "Pool Swim", ms: 0.62, min: 38, hr: 128, up: 0, kcal: 9 },
    cycling: { name: "Road Cycling", ms: 7.1, min: 95, hr: 132, up: 380, kcal: 9.5 },
    hiking: { name: "Hike", ms: 1.15, min: 150, hr: 112, up: 420, kcal: 6.5 },
    walking: { name: "Walk", ms: 1.4, min: 45, hr: 96, up: 25, kcal: 4.5 },
  }[type]!;
  const minutes = spec.min * (1 + 0.15 * noise(`other-min:${iso}`));
  return {
    id: activityId(iso, 2), date: iso, type, name: spec.name, start: `${iso} 16:20:00`,
    distanceM: round(spec.ms * minutes * 60), durationS: round(minutes * 60),
    avgHr: Math.round(spec.hr + 4 * noise(`other-hr:${iso}`)), kcal: Math.round(minutes * spec.kcal),
    elevationM: Math.round(spec.up * (0.7 + 0.6 * chance(`other-up:${iso}`))), maxSpeed: round(spec.ms * 1.7, 2),
  };
}

// ── Gym ─────────────────────────────────────────────────────────────────────

/** Title, working weight at the start of a training year, reps, sets. */
type Lift = [title: string, kg: number, reps: number, sets: number];
const GYM: Record<string, Lift[]> = {
  Push: [["Bench Press (Barbell)", 77.5, 6, 4], ["Overhead Press (Barbell)", 47.5, 7, 3], ["Incline Bench Press (Dumbbell)", 26, 10, 3], ["Lateral Raise (Dumbbell)", 10, 14, 3], ["Triceps Pushdown", 30, 12, 3]],
  Pull: [["Deadlift (Barbell)", 125, 4, 3], ["Pull Up", 0, 8, 4], ["Bent Over Row (Barbell)", 70, 8, 3], ["Face Pull", 22.5, 15, 3], ["Bicep Curl (Dumbbell)", 14, 11, 3]],
  Legs: [["Squat (Barbell)", 100, 5, 4], ["Romanian Deadlift (Barbell)", 85, 9, 3], ["Leg Press (Machine)", 160, 11, 3], ["Standing Calf Raise (Machine)", 70, 14, 3], ["Plank", 0, 1, 3]],
};
const GYM_DAYS: Record<number, string> = { 0: "Push", 1: "Pull", 3: "Legs" };

export interface GymSession { id: string; date: string; title: string; start: string; end: string; minutes: number; workout: Record<string, unknown> }
/** Monday Push, Tuesday Pull, Thursday Legs, as the plan's gym days say. */
export function gymOn(iso: string): GymSession | null {
  const title = GYM_DAYS[weekday(iso)];
  if (!title || iso === raceFor(iso) || dayNumber(raceFor(iso)) - dayNumber(iso) < 6 || chance(`gym:${iso}`) < 0.1) return null;
  // Strength climbs for half a year and falls back while the weight is cut.
  const strong = 1 + 0.07 * (1 - cutProgress(iso));
  const minutes = Math.round(58 + 7 * noise(`gym-min:${iso}`));
  const start = new Date(`${iso}T15:30:00Z`);
  const end = new Date(start.getTime() + minutes * 60_000);
  const exercises = GYM[title].map(([name, kg, reps, sets], e) => ({
    index: e, title: name, notes: "", superset_id: null, exercise_template_id: `demo-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`,
    sets: Array.from({ length: sets }, (_, i) => ({
      index: i, type: "normal",
      weight_kg: kg === 0 ? null : Math.round((kg * strong * (1 + 0.02 * noise(`kg:${iso}:${name}`))) / 2.5) * 2.5,
      reps: name === "Plank" ? null : Math.max(3, reps - (i > 1 ? 1 : 0) + Math.round(noise(`reps:${iso}:${name}:${i}`) * 0.7)),
      duration_seconds: name === "Plank" ? 60 : null, distance_meters: null, rpe: round(7.5 + 0.5 * i, 1),
    })),
  }));
  // The numbering counts days, so a session keeps its number in every build.
  const id = `demo-workout-${dayNumber(iso)}`;
  return {
    id, date: iso, title, start: start.toISOString(), end: end.toISOString(), minutes,
    workout: { id, title, description: "", start_time: start.toISOString(), end_time: end.toISOString(), updated_at: end.toISOString(), created_at: end.toISOString(), exercises },
  };
}

/** Heart rate every two minutes over a gym session, in the shape of Garmin's daily heart rates. */
export function gymHeartRates(s: GymSession): Array<[number, number]> {
  const t0 = Date.parse(s.start);
  return Array.from({ length: Math.floor(s.minutes / 2) + 1 }, (_, i) =>
    [t0 + i * 120_000, Math.round(104 + 14 * Math.min(1, i / 5) + 13 * Math.sin(i * 1.9) + 4 * noise(`ghr:${s.id}:${i}`))]);
}

// ── Body weight ─────────────────────────────────────────────────────────────

const CUT_ANCHOR = dayNumber("2026-10-19");
const HALF_CYCLE = 182;
/** 0 at the start of a cut and 1 at its end, and back to 0 over the bulk. */
export function cutProgress(iso: string): number {
  const p = mod(dayNumber(iso) - CUT_ANCHOR, 2 * HALF_CYCLE) / HALF_CYCLE;
  return p < 1 ? p : 2 - p;
}
export const isCutting = (iso: string): boolean => mod(dayNumber(iso) - CUT_ANCHOR, 2 * HALF_CYCLE) < HALF_CYCLE;
export const phaseStart = (iso: string): string => isoDay(dayNumber(iso) - mod(dayNumber(iso) - CUT_ANCHOR, HALF_CYCLE));
export const weightTrend = (iso: string): number => 84 - 7 * cutProgress(iso);
/** Seven kilos in half a year, about 296 kcal a day. Negative in the bulk. */
export const deficitOn = (iso: string): number => (isCutting(iso) ? 300 : -300);
export const bodyFat = (iso: string): number => round(21.5 - 6 * cutProgress(iso), 1);
/** A weigh-in on most mornings. */
export function weighIn(iso: string): number | null {
  if (chance(`scale:${iso}`) > 0.7) return null;
  return round(weightTrend(iso) + 0.35 * noise(`kg:${iso}`), 2);
}

// ── Nights and days ─────────────────────────────────────────────────────────

/** How much the day before weighs on this one, from 0 to about 1.3. */
const carried = (iso: string): number => {
  const y = shiftDay(iso, -1);
  return ((runOn(y)?.load ?? 0) + (gymOn(y) ? 60 : 0)) / 220;
};

export interface Night { bedMs: number; wakeMs: number; total: number; deep: number; light: number; rem: number; awake: number; score: number; hrv: number; hrvWeek: number; rhr: number; battery: number; spo2: number; spo2Low: number; breath: number; stress: number }
const hrvOf = (iso: string): number => Math.round(64 + 4 * Math.sin(dayNumber(iso) / 23) - 9 * carried(iso) + 4.5 * noise(`hrv:${iso}`));

export function nightBefore(iso: string): Night {
  const late = weekday(iso) >= 5 ? 40 : 0;
  const total = Math.round((7.35 + (late ? 0.35 : 0) + 0.25 * carried(iso) + 0.55 * noise(`sleep:${iso}`)) * 3600);
  const deep = Math.round(total * (0.185 + 0.03 * noise(`deep:${iso}`)));
  const rem = Math.round(total * (0.225 + 0.03 * noise(`rem:${iso}`)));
  const awake = Math.round(Math.max(120, 1200 + 480 * noise(`awake:${iso}`)));
  const bed = Date.parse(`${shiftDay(iso, -1)}T22:50:00Z`) + (late + 18 * noise(`bed:${iso}`)) * 60_000;
  const week = Array.from({ length: 7 }, (_, i) => hrvOf(shiftDay(iso, -i)));
  const hours = total / 3600;
  return {
    bedMs: Math.round(bed), wakeMs: Math.round(bed + (total + awake) * 1000), total, deep, rem, light: total - deep - rem, awake,
    score: Math.max(45, Math.min(97, Math.round(80 + 11 * (hours - 7.4) + 40 * (deep / total - 0.185) + 3 * noise(`score:${iso}`)))),
    hrv: hrvOf(iso), hrvWeek: Math.round(week.reduce((a, b) => a + b, 0) / 7),
    rhr: Math.round(50 + 2.4 * carried(iso) - 0.4 * (fitness(iso) - 46) + 1.1 * noise(`rhr:${iso}`)),
    battery: Math.max(35, Math.min(100, Math.round(83 + 8 * (hours - 7.4) - 9 * carried(iso) + 4 * noise(`bb:${iso}`)))),
    spo2: round(96.3 + 0.7 * noise(`ox:${iso}`), 1), spo2Low: Math.round(91 + 1.5 * noise(`oxl:${iso}`)),
    breath: round(13.8 + 0.4 * noise(`br:${iso}`), 1), stress: Math.round(Math.max(8, 17 + 4 * noise(`st:${iso}`))),
  };
}

export interface DaySummary { steps: number; distanceM: number; floors: number; bmr: number; active: number; total: number; stress: number; stressMax: number; charged: number; drained: number; moderate: number; vigorous: number }
export function dayOf(iso: string): DaySummary {
  const run = runOn(iso), gym = gymOn(iso), other = otherActivityOn(iso);
  const walked = Math.round(Math.max(2500, 7600 + (weekday(iso) >= 5 ? 900 : 0) + 1700 * noise(`steps:${iso}`)));
  const steps = walked + Math.round((run?.distanceM ?? 0) * 1.15);
  const bmr = Math.round(10 * weightTrend(iso) + 6.25 * HEIGHT_CM - 5 * 32 + 5);
  const active = Math.round(walked * 0.0005 * weightTrend(iso)) + (run?.kcal ?? 0) + (gym ? Math.round(gym.minutes * 5.6) : 0) + (other?.kcal ?? 0);
  const night = nightBefore(iso);
  const charged = Math.max(20, night.battery - 22);
  return {
    steps, distanceM: Math.round(walked * 0.76 + (run?.distanceM ?? 0)), floors: Math.round(6 + 5 * chance(`fl:${iso}`)), bmr, active, total: bmr + active,
    stress: Math.round(Math.max(12, 29 + 5 * carried(iso) + 5 * noise(`str:${iso}`))), stressMax: Math.round(82 + 7 * noise(`strm:${iso}`)),
    charged, drained: Math.max(20, Math.round(charged + 6 * noise(`dr:${iso}`))),
    moderate: Math.round(18 + 14 * chance(`mod:${iso}`)), vigorous: run && run.kind !== "easy" ? Math.round(run.durationS / 60 * 0.6) : 0,
  };
}

/** What a person would answer in the morning check-in, 1 (very good) to 7 (very bad). */
export function morningAnswers(iso: string): { fatigue: number; sleep: number; stress: number; soreness: number } {
  const clamp = (x: number) => Math.max(1, Math.min(7, Math.round(x)));
  const night = nightBefore(iso);
  return {
    fatigue: clamp(2.2 + 1.5 * carried(iso) + 0.6 * noise(`hf:${iso}`)), sleep: clamp(3 - 1.2 * (night.total / 3600 - 7.3) + 0.4 * noise(`hs:${iso}`)),
    stress: clamp(2.6 + 0.7 * noise(`hst:${iso}`)), soreness: clamp(2 + 1.4 * carried(iso) + 0.6 * noise(`hso:${iso}`)),
  };
}
/** How hard the day felt, 1 to 10. */
export function effortOn(iso: string): number {
  const run = runOn(iso);
  if (run) return { race: 10, intervals: 8, tempo: 7, long: 6 }[run.kind] ?? 4;
  return gymOn(iso) ? 6 : 2;
}

/** Race fitness as a watch would show it, a little above the race's own number. */
export const watchVo2max = (iso: string): number => round(fitness(iso) + 4.2 + 0.25 * noise(`vo2:${iso}`), 1);
export const watchHalfPrediction = (iso: string): number => Math.round(timeFromVdot(fitness(iso) + 0.4, HM_M));
