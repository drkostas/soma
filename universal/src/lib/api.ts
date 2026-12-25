import { useCallback, useEffect, useState } from "react";
import type { EnergyFloor, ModeResponse } from "./diet-mode";
import type { DrinkKind, HydrationDay } from "./hydration";
import type { InjuryState, InjuryType } from "./injury";
import type { Taper } from "./taper";
import type { CheckinAnswers, CheckinDay, ScoffKey, ScreeningResult } from "./checkin";
import type { BodyFatAnswer } from "./body-fat";
import type { ProfileValue, Reminder } from "macro-engine-core";
import type { Milestones, WeekReview, WindowDays, WindowReview, YearReview } from "./reviews";
import { withDeviceTz } from "./device-tz";

import { getStoredAuth } from "./auth-store";

/** The build's API base (EXPO_PUBLIC_API_URL). `API_BASE` starts here and can be redirected by
 *  the sign-in screen for installs without an embedded token (soma#796). */
export const DEFAULT_API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3456";
export let API_BASE = DEFAULT_API_BASE;
export function hostOf(base: string): string {
  return base.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

/** Daemon-class routes (Live DJ today, chat next) run on the Mac behind `tailscale serve`,
 *  never on Vercel: the DJ is a detached process with local status files. EXPO_PUBLIC_DAEMON_URL
 *  points the app there (e.g. https://chat.example.org:8448); unset → same host as
 *  the API, which is right for local dev and honest for prod (the call then fails visibly). */
export let DAEMON_BASE = process.env.EXPO_PUBLIC_DAEMON_URL ?? API_BASE;
/** Host shown on the Live DJ screen so it is never a mystery where the DJ runs. */
export let DAEMON_HOST = hostOf(DAEMON_BASE);

/** Personal API token for prod (soma.gkos.dev gates /api/* behind a session;
    the token bypasses that for this native client). Empty in local dev. */
const API_TOKEN = process.env.EXPO_PUBLIC_API_TOKEN;
/** True for the embedded-token build; false for a store or side-loaded install that signs in. */
export const EMBEDDED_TOKEN = Boolean(API_TOKEN);
// Every request also carries the phone's timezone, read afresh each time (soma#1125). Without it the
// server could only fall back to Athens, because the app sends no cookie.
export const AUTH_HEADERS: Record<string, string> = withDeviceTz(
  API_TOKEN ? { Authorization: `Bearer ${API_TOKEN}` } : {},
);
export type AuthSource = "embedded" | "stored" | "none";
/** Where the current bearer comes from; the Status and Sign-in screens show it. */
export let AUTH_SOURCE: AuthSource = API_TOKEN ? "embedded" : "none";

/** Redirect every fetch to `baseUrl` with `token` (soma#796). Module bindings are live, so the
 *  screens that read `API_BASE` or spread `AUTH_HEADERS` at call time pick the change up at once.
 *  A null token with source "embedded" restores the build's token; "none" clears the header. */
export function applyAuth(baseUrl: string | null, token: string | null, source: AuthSource): void {
  if (baseUrl) {
    API_BASE = baseUrl.replace(/\/+$/, "");
    if (!process.env.EXPO_PUBLIC_DAEMON_URL) { DAEMON_BASE = API_BASE; DAEMON_HOST = hostOf(API_BASE); }
  }
  if (token) AUTH_HEADERS.Authorization = `Bearer ${token}`;
  else if (source === "embedded" && API_TOKEN) AUTH_HEADERS.Authorization = `Bearer ${API_TOKEN}`;
  else delete AUTH_HEADERS.Authorization;
  AUTH_SOURCE = source;
}
/** Startup: apply credentials the sign-in screen stored earlier. A no-op when nothing is stored,
 *  which keeps the embedded-token build exactly as before. */
export async function applyStoredAuth(): Promise<void> {
  const stored = await getStoredAuth().catch(() => null);
  if (!stored) return;
  applyAuth(stored.baseUrl || null, stored.token || null, stored.token ? "stored" : AUTH_SOURCE);
}

/** Image source for an activity's generated share card. Includes the auth
 *  header (React Native <Image> forwards `headers` on native; prod gates /api/*). */
export function activityImageSource(activityId: string, branding = true) {
  return { uri: `${API_BASE}/api/activity/${encodeURIComponent(activityId)}/image?branding=${branding ? "1" : "0"}`, headers: AUTH_HEADERS };
}
/** Web's "Upload to Strava" (POST /api/activity/[id]/strava-photo). Resolves with the server's error text on failure (soma#760). */
export async function uploadActivityPhotoToStrava(activityId: string, branding: boolean): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/activity/${encodeURIComponent(activityId)}/strava-photo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ branding }),
    });
    if (res.ok) return { ok: true };
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: j.error ?? `Upload failed (${res.status})` };
  } catch (e) {
    return { ok: false, error: String((e as Error).message ?? e) };
  }
}
/** Shareable summary image for a Hevy workout (/api/workout/[id]/image). */
export function workoutImageSource(workoutId: string) {
  return { uri: `${API_BASE}/api/workout/${encodeURIComponent(workoutId)}/image`, headers: AUTH_HEADERS };
}

/**
 * GET JSON with one automatic retry. Serverless DBs (Neon) can return a transient
 * 5xx or a "fetch failed" on cold start; a single-shot fetch would leave the screen
 * blank until manual reload. One short-delay retry smooths that over. `path` is
 * relative to API_BASE.
 */
export async function fetchJson<T>(path: string, retries = 1): Promise<T> {
  return fetchJsonFrom<T>(API_BASE, path, retries);
}

/** Same as fetchJson but against an explicit base (API_BASE or DAEMON_BASE). */
export async function fetchJsonFrom<T>(base: string, path: string, retries = 1): Promise<T> {
  try {
    const r = await fetch(`${base}${path}`, { headers: AUTH_HEADERS });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if (retries > 0) {
      await new Promise((res) => setTimeout(res, 600));
      return fetchJsonFrom<T>(base, path, retries - 1);
    }
    throw e;
  }
}

export interface MacroSet {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

export interface SomaMealItem { name?: string; grams?: number; ingredient_id?: string; calories?: number; protein?: number; carbs?: number; fat?: number; fiber?: number }
export interface SomaMeal {
  id: number;
  meal_slot: string;
  /** Logged on a future date: a plan, not a record (soma#873). */
  planned?: boolean;
  source?: string | null;
  preset_meal_id?: string | null;
  calories: number; protein: number; carbs: number; fat: number; fiber: number;
  items?: SomaMealItem[];
  logged_at?: string;
}
export interface SomaBreakdown {
  totalBurn?: number; bmr?: number;
  stepCalories?: number; stepCaloriesPredicted?: number; expectedSteps?: number; actualSteps?: number;
  runCalories?: number; /** A FLAG, not a figure: true when the run really happened. `runCalories` is the number. */
  runActual?: boolean; runPredicted?: number; runEnabled?: boolean; runActualDistKm?: number; runDistanceKm?: number;
  gymCalories?: number; gymBreakdown?: { title: string; calories: number; predicted?: number; actual?: boolean }[];
  drinkCalories?: number; deficit?: number;
  /** The deficit the mode planned before the energy floor acted (#1334). */
  deficitPlanned?: number;
  /** The energy floor for the day's mode, or null without a fat-free mass. */
  floor?: EnergyFloor | null;
  weightKg?: number;
  // Dynamically recomputed targets for the day (run/gym/drink/macro-floor adjusted).
  // Web reads these; the app must too, or it shows stale stored plan.target_* goals.
  targetIntake?: number;
  adjustedTargets?: { calories?: number; protein?: number; carbs?: number; fat?: number; fiber?: number };
}
/** One 7-day trend row. `counted` = closed AND over the coverage floor (#699); only those feed totals or earn a colour. */
export type DaySource = "observed" | "partial" | "extrapolated" | "unknown";
/** `source` (soma#891): observed = logged or closed by hand; partial/extrapolated = filled from the scale
 *  between `intervalStart` and `intervalEnd`; unknown = nothing to say. `counted` = not unknown. */
export interface TrendDay {
  date: string; ate: number; burn: number; deficit: number; closed: boolean; isToday: boolean; coverage?: number | null; counted?: boolean;
  source?: DaySource; intervalStart?: string | null; intervalEnd?: string | null;
}
export interface LoggedDrink {
  id: number; name: string; drink_type: string; quantity: number;
  calories: number; carbs?: number; alcohol_grams?: number; fat_oxidation_pause_hours?: number;
}
export interface SomaPlan {
  plan: { target_calories: number; target_protein: number; target_carbs: number; target_fat: number; target_fiber: number; status?: string; planned_run_km?: number | null; expected_steps?: number | null } | null;
  runEnabled?: boolean;
  selectedWorkouts?: string[];
  consumed: MacroSet;
  remaining: MacroSet | null;
  slotBudgets: Record<string, { calories: number; protein?: number; carbs?: number; fat?: number; fiber?: number }> | null;
  skippedSlots?: string[];
  meals?: SomaMeal[];
  drinks?: LoggedDrink[];
  breakdown?: SomaBreakdown | null;
  adaptive: { effectiveTdee: number; reportedTdee: number; driftFlag: boolean; deficitDurationDays: number; dietBreakLevel: string } | null;
  trend7d?: {
    adherence?: { ratio: number; status: string; weeklyActual: number; weeklyGoal: number } | null;
    days?: TrendDay[];
    totalDeficit?: number; goalDeficit?: number; closedDays?: number;
  };
  /** Today's own estimate: logged so far plus the unlogged share at the current interval's rate (soma#891). */
  deficitEstimate?: { ate: number; burn: number; deficit: number; source: DaySource; intervalStart: string | null; intervalEnd: string | null } | null;
  /** Is nutrition in use this week (#698/#714). Gate the log-derived numbers on state === "complete". */
  engagement?: { state: "absent" | "partial" | "complete"; coverage: number; basis: string; weekFloorDays?: number };
  /** The scale: OLS over 14 days, null slope until 3 weigh-ins. Leads when weightTrendPrimary. */
  weightTrend?: { kgPerWindow: number | null; windowDays: number; weighIns: number; latestKg: number | null; basis: string } | null;
  weightTrendPrimary?: boolean;
}

export interface Today {
  total_steps?: number;
  total_distance_meters?: number;
  active_kilocalories?: number;
  total_kilocalories?: number;
  resting_heart_rate?: number;
  min_heart_rate?: number;
  max_heart_rate?: number;
  avg_stress_level?: number;
  max_stress_level?: number;
  body_battery_max?: number;
  body_battery_drained?: number;
  moderate_intensity_minutes?: number;
  vigorous_intensity_minutes?: number;
}

/**
 * Wire a hook's refetch() to a pull-to-refresh RefreshControl. The GET hooks
 * don't expose a completion promise, so we clear the spinner after a short beat
 * (the retry-aware fetchJson usually resolves well within it).
 */
export function usePullRefresh(refetch: () => void) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    refetch();
    setTimeout(() => setRefreshing(false), 900);
  }, [refetch]);
  return { refreshing, onRefresh };
}

/** soma's daily health metrics (Overview). */
export function useToday() {
  const [data, setData] = useState<Today | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<Today>("/api/health/today")
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => { alive = false; };
  }, [reload]);
  return { data, error, refetch: () => setReload((n) => n + 1) };
}

// ---- This-week vs last-week per-day breakdown (Overview This-Week drill-down) ----
export interface WeekDay { day: string; date: string; sessions: number; hours: number; km: number; calories: number }
export interface WeeklyComparison { this_week: WeekDay[]; last_week: WeekDay[]; totals?: unknown }
/** Per-day Mon–Sun training breakdown from /api/weekly-comparison. */
export function useWeeklyComparison(enabled: boolean) {
  const [data, setData] = useState<WeeklyComparison | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchJson<WeeklyComparison>("/api/weekly-comparison")
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled]);
  return { data };
}

export interface TrainingBreakdown {
  date: string;
  readiness: {
    traffic_light: string;
    composite_score: number | null;
    hrv_z_score: number | null;
    sleep_z_score: number | null;
    rhr_z_score: number | null;
    body_battery_z_score: number | null;
  };
  pmc: { ctl: number; atl: number; tsb: number };
  fitness: {
    vo2max: number | null;
    decoupling_pct: number | null;
    weight_kg: number | null;
    vdot_adjusted: number | null;
    efficiency_factor?: number | string | null;
    race_prediction_seconds?: number | string | null;
  } | null;
  /** 30-day fitness_trajectory rows for web's external-signal sparklines (soma#786). */
  history?: {
    date: string; efficiency_factor: number | string | null; decoupling_pct: number | string | null;
    race_prediction_seconds: number | string | null; vdot_adjusted: number | string | null; weight_kg: number | string | null;
  }[];
}

/** soma's training breakdown: PMC (fitness/fatigue/form), readiness, fitness markers. */
export function useTraining(date: string) {
  const [data, setData] = useState<TrainingBreakdown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<TrainingBreakdown>(`/api/training/breakdown?date=${date}`)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => { alive = false; };
  }, [date, reload]);
  return { data, error, refetch: () => setReload((n) => n + 1) };
}

export interface Calibration {
  phase: number;
  dataDays: number;
  weights: { hrv: number; sleep: number; rhr: number; bb: number };
  forceEqual: boolean;
}

/** Readiness calibration state (from the training graph endpoint). */
export function useCalibration(date: string) {
  const [cal, setCal] = useState<Calibration | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ calibration: Calibration }>(`/api/training/graph?date=${date}`)
      .then((d) => alive && setCal(d.calibration ?? null))
      .catch(() => {});
    return () => { alive = false; };
  }, [date, reload]);
  return { cal, refetch: () => setReload((n) => n + 1) };
}

/** Toggle readiness weighting between adaptive and force-equal. Returns true on success. */
/** Save edited workout steps for one planned day (web's per-step editor → POST
 *  /api/training/delta/save, `updatedWorkouts[].workoutSteps`). Returns true on success. */
export async function saveWorkoutSteps(dayId: number, steps: WorkoutStep[]): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/training/delta/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ sliderFactor: 1.0, updatedWorkouts: [{ dayId, workoutSteps: steps }] }),
  });
  return res.ok;
}

export async function toggleCalibration(forceEqual: boolean): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/training/calibration/toggle`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ forceEqual }),
  });
  return res.ok;
}

// ---- Forward simulation: full training-plan schedule + PMC/readiness/fitness/comparison ----
export interface WorkoutStep {
  step_type: string;
  description?: string | null;
  hr_zone?: number | null;
  target_type?: string | null;
  duration_type?: string | null;
  duration_value?: number | null;
}
export interface PlanDay {
  id: number;
  dayDate: string;
  weekNumber: number;
  runType: string;
  runTitle: string;
  targetDistanceKm: number | null;
  workoutSteps: WorkoutStep[] | null;
  loadLevel?: string | null;
  gymWorkout?: string | null;
  gymNotes?: string | null;
  completed: boolean;
  garminWorkoutId?: string | null;
  garminPushStatus?: string | null;
  actualDistanceKm?: number | null;
}
export interface ComparisonPoint { date: string; [k: string]: number | string }
export interface ForwardSim {
  today: string;
  epocScaleFactor?: number;
  pmc: { ctl: number; atl: number; tsb: number } | null;
  banister?: { p0: number; k1: number; k2: number; tau1: number; tau2: number; nAnchors: number } | null;
  readiness: { compositeZ: number | null; trafficLight: string } | null;
  calibration: Calibration | null;
  fitness: { vo2max: number | null; vdotAdjusted: number | null; weightKg: number | null; calibrationWeightKg?: number } | null;
  planDays: PlanDay[];
  comparison: {
    load: ComparisonPoint[];
    readiness: ComparisonPoint[];
    fitness: ComparisonPoint[];
    racePrediction: ComparisonPoint[];
  } | null;
  /** Whether a plan is LIVE and why (#698/#714). planDays is empty unless planLive. */
  engagement?: {
    state: "absent" | "partial" | "complete" | "dormant";
    coverage: number;
    basis: string;
    planLive: boolean;
    planName: string | null;
    trailingCompletion: number | null;
  };
  /** What the athlete actually did over the trailing window; the projection baseline when no plan is live. */
  fallback?: { windowDays: number; meanDailyLoad: number; activeDays: number; label: string };
}

/** The full forward-simulation payload: schedule + PMC + readiness + fitness + comparison. */
/** The plan lifecycle (soma#926): every plan with its state, sessions done out of planned, pushed workouts ahead. */
export type PlanState = "none" | "live" | "paused" | "finished" | "dropped";
export interface PlanSummary {
  id: number; name: string | null; raceDate: string | null; goalTimeSeconds: number | null;
  createdAt: string | null; droppedAt: string | null; state: PlanState;
  sessionsPlanned: number; sessionsDone: number; pushedAhead: number; basis: string;
}
export interface PlanLifecycle { current: PlanSummary | null; past: PlanSummary[] }
export function usePlanLifecycle() {
  const [data, setData] = useState<PlanLifecycle | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<PlanLifecycle>("/api/training/plan").then((d) => alive && setData(d)).catch(() => alive && setData({ current: null, past: [] }));
    return () => { alive = false; };
  }, [reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}
/** Drop the current plan; its pushed upcoming workouts leave Garmin. */
export async function dropPlan(): Promise<{ ok: boolean; removed?: number; error?: string }> {
  const res = await fetch(`${API_BASE}/api/training/plan`, { method: "POST", headers: { ...AUTH_HEADERS, "Content-Type": "application/json" }, body: JSON.stringify({ action: "drop" }) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, removed: j.removed, error: j.error };
}
/** A new plan from the generator becomes the one current plan. */
export async function createPlan(raceDate: string, raceDistanceKm: number, goalTimeSeconds: number, name?: string): Promise<{ ok: boolean; days?: number; error?: string }> {
  const res = await fetch(`${API_BASE}/api/training/plan`, { method: "POST", headers: { ...AUTH_HEADERS, "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", raceDate, raceDistanceKm, goalTimeSeconds, name }) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, days: j.days, error: j.error };
}

/** A race result entered by hand (#1285), with the VDOT its distance and time imply. */
export interface RaceResult {
  id: number; date: string; distanceM: number; distanceLabel: string; timeSeconds: number; name: string | null; vdot: number;
}
/** The race results, newest first. Null while loading; an empty list when the server has none or cannot be reached. */
export function useRaceResults() {
  const [data, setData] = useState<RaceResult[] | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ results?: RaceResult[] }>("/api/training/race-results")
      .then((d) => alive && setData(d.results ?? []))
      .catch(() => alive && setData([]));
    return () => { alive = false; };
  }, [reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}
/** Add a race result. The server checks it with banister's checkRaceResult and answers its refusal in `error`. */
export async function addRaceResult(body: { date: string; distance?: string; distanceKm?: string; time: string; name?: string }): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/training/race-results`, { method: "POST", headers: { ...AUTH_HEADERS, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, error: j.error };
  } catch {
    return { ok: false, error: "The race was not saved. Check the connection and try again." };
  }
}
/** Remove a race result by its id. */
export async function removeRaceResult(id: number): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/training/race-results?id=${id}`, { method: "DELETE", headers: AUTH_HEADERS });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, error: j.error };
  } catch {
    return { ok: false, error: "The race was not removed. Check the connection and try again." };
  }
}

export function useForwardSim(date: string) {
  const [data, setData] = useState<ForwardSim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Loading is derived from a request key (react-hooks/set-state-in-effect).
  const key = `${date}|${reload}`;
  const [settled, setSettled] = useState<string | null>(null);
  const loading = settled !== key;
  useEffect(() => {
    let alive = true;
    fetchJson<ForwardSim>(`/api/training/forward-sim?date=${date}`)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)))
      .finally(() => alive && setSettled(key));
    return () => { alive = false; };
  }, [date, key]);
  return { data, loading, error, refetch: () => setReload((n) => n + 1) };
}

// ---- Optimal-vs-actual VDOT trajectory (banister projection to race date) ----
export interface TrajectoryPoint {
  date: string;
  optimal: number;
  /** The Banister VDOT with the fatigue term left out, the VDOT with fresh legs (#1320). Absent from an older server. */
  fitnessOnly?: number | null;
  actual: number | null;
}
export interface TrajectoryData { trajectory: TrajectoryPoint[]; raceDate: string | null; goalVdot: number | null }

/** Banister-projected optimal VDOT curve to the race date vs actual, + goal VDOT. */
export function useTrajectory() {
  const [data, setData] = useState<TrajectoryData | null>(null);
  useEffect(() => {
    let alive = true;
    fetchJson<TrajectoryData>("/api/training/trajectory")
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return { data };
}

// ---- Activity match: per plan-day matched Garmin activity + completion score ----
export interface MatchedActivity {
  distance_km: number | string | null; duration_min: number | string | null;
  avg_pace_sec_km: number | null; avg_hr: number | null; max_hr: number | null;
  calories: number | null; garmin_id: number | null;
}
export interface ActivityMatch {
  dayId: number; dayDate: string; matched: boolean;
  completionScore: number | null; activity: MatchedActivity | null;
}

/** Matched Garmin activities per plan day, keyed by dayId. */
export function useActivityMatches() {
  const [byDay, setByDay] = useState<Record<number, ActivityMatch>>({});
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<ActivityMatch[]>("/api/training/activity-match")
      .then((d) => {
        if (!alive) return;
        const map: Record<number, ActivityMatch> = {};
        for (const m of d ?? []) map[m.dayId] = m;
        setByDay(map);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [reload]);
  return { byDay, refetch: () => setReload((n) => n + 1) };
}

/** Queue a plan day's workout for Garmin push (the plan-push cron completes it).
    Mirrors the web GarminPushButton: PATCH garmin_push_status → "pending". */
export async function requestGarminPush(dayId: number): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/training/day/${dayId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ garmin_push_status: "pending" }),
  });
  return res.ok;
}

/** Toggle a plan day's completion. Passes the existing actual distance through so
    the PATCH route (which nulls it when omitted) doesn't wipe matched-activity data. */
export async function setDayCompletion(
  dayId: number,
  completed: boolean,
  actualDistanceKm?: number | null,
): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/training/day/${dayId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ completed, actual_distance_km: actualDistanceKm ?? null }),
  });
  return res.ok;
}

/** Toggle a sync rule on/off (PATCH /api/connections/rules/[id]). Returns true on success. */
export async function setRuleEnabled(id: number, enabled: boolean): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/connections/rules/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ enabled }),
  });
  return res.ok;
}

/** Trigger a manual sync run (POST /api/sync). Returns true on success. */
export async function triggerSync(source?: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(source ? { source } : {}),
  });
  return res.ok;
}

/** Create a sync rule (POST /api/connections/rules). Returns true on success. */
export async function createSyncRule(rule: {
  source_platform: string; activity_type: string; destinations: Record<string, unknown>; enabled?: boolean; preprocessing?: string[]; priority?: number;
}): Promise<number | null> {
  const res = await fetch(`${API_BASE}/api/connections/rules`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ enabled: true, ...rule }),
  });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { rule?: { id?: number } } | null;
  return typeof body?.rule?.id === "number" ? body.rule.id : -1;
}

/** Web's Connections → Disconnect (DELETE /api/connections/[platform] marks the credentials
 *  disconnected; Spotify has its own POST /api/playlist/spotify/disconnect). Destructive for the
 *  user's link: callers confirm first, and the device flows never tap it (soma#795). */
export async function disconnectPlatform(platform: string): Promise<boolean> {
  const res = platform === "spotify"
    ? await fetch(`${API_BASE}/api/playlist/spotify/disconnect`, { method: "POST", headers: { ...AUTH_HEADERS } })
    : await fetch(`${API_BASE}/api/connections/${encodeURIComponent(platform)}`, { method: "DELETE", headers: { ...AUTH_HEADERS } });
  return res.ok;
}
/** Web's Duplicates tab (GET /api/duplicates): candidate pairs of Garmin activities. */
export interface DuplicateSide { id: number; name: string; type: string; startTime: string; duration: number; distance: number; calories: number | null; avgHr: number | null; maxHr: number | null; detailEndpoints: number }
export interface DuplicatePairs { pairs: { a: DuplicateSide; b: DuplicateSide }[]; count: number; error?: string }
export function useDuplicates(enabled: boolean) {
  const [data, setData] = useState<DuplicatePairs | null>(null);
  // Loading while enabled and nothing has arrived (the catch stores an error result).
  const loading = enabled && data == null;
  useEffect(() => {
    if (!enabled || data) return;
    let alive = true;
    fetchJson<DuplicatePairs>("/api/duplicates").then((d) => alive && setData(d)).catch(() => alive && setData({ pairs: [], count: 0, error: "unavailable" }));
    return () => { alive = false; };
  }, [enabled, data]);
  return { data, loading };
}
/** Web's Activity Sync Manager "Sync" action (POST /api/sync/activity): forward one activity to a
 *  destination. An outward write (Strava); the device flows never trigger it (soma#795). */
export async function syncActivityTo(source_platform: string, source_id: string, destination: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/sync/activity`, {
    method: "POST", headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ source_platform, source_id, destination }),
  });
  return res.ok;
}

/** Delete a sync rule (DELETE /api/connections/rules/[id]). Returns true on success. */
export async function deleteSyncRule(id: number): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/connections/rules/${id}`, {
    method: "DELETE",
    headers: { ...AUTH_HEADERS },
  });
  return res.ok;
}

// ---- Notification preferences (server-persisted singleton) ----
export interface NotificationPrefs {
  enabled: boolean;
  on_sync_workout: boolean;
  on_sync_run: boolean;
  on_sync_error: boolean;
  on_milestone: boolean;
  on_playlist_ready: boolean;
}
/** Read the persisted notification preferences (GET /api/notifications/preferences). */
export async function getNotificationPrefs(): Promise<NotificationPrefs | null> {
  try { return await fetchJson<NotificationPrefs>("/api/notifications/preferences"); }
  catch { return null; }
}
/** Persist notification preferences (PUT /api/notifications/preferences). */
export async function setNotificationPrefs(prefs: NotificationPrefs): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(prefs),
  });
  return res.ok;
}

/** Apply a what-if intensity factor to upcoming plan days (POST /api/training/intensity).
 *  Best-effort — the server owns the re-sim + persist; returns true on success. */
export async function applyIntensity(factor: number, dayIds: number[]): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/training/intensity`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ factor, day_ids: dayIds }),
  });
  return res.ok;
}

/** Submit platform credentials to connect it (POST /api/connections/[platform]). */
export async function connectPlatform(platform: string, credentials: Record<string, string>): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/connections/${platform}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(credentials),
  });
  return res.ok;
}

// ---- Running trends: training-load/ACWR + cadence/stride ----
export interface LoadPoint { date: string; acute: number | null; chronic: number | null; acwr: number | null }
export interface CadencePoint { date: string; cadence: number | null; stride: number | null }
export interface RunningTrends { loadTrend: LoadPoint[]; cadenceStride: CadencePoint[] }

/** Training-load/ACWR trend + cadence/stride from /api/running/trends. */
export function useRunningTrends(range: string) {
  const [data, setData] = useState<RunningTrends | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<RunningTrends>(`/api/running/trends?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Running fitness scores (endurance + hill) ----
export interface EndurancePoint { date: string; score: number | null; classification: number | null }
export interface HillPoint { date: string; score: number | null; strength: number | null; endurance: number | null }
export interface FitnessScores {
  endurance: { trend: EndurancePoint[]; latest: EndurancePoint | null };
  hill: { trend: HillPoint[]; latest: HillPoint | null };
}

/** Endurance + hill fitness scores from /api/running/fitness-scores. */
export function useFitnessScores(range: string) {
  const [data, setData] = useState<FitnessScores | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<FitnessScores>(`/api/running/fitness-scores?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Deep activities data (monthly distribution, kite deep-dive, full list) ----
export interface MonthSports { month: string; sports: Record<string, number> }
export interface KiteSession {
  date: string; spot: string | null; maxSpeedKts: number | null;
  distanceKm: number | null; jumpM: number | null; windKts: number | null; gustKts: number | null;
}
export interface ActivityRow {
  activity_id: string; type_key: string; sport: string; date: string; name: string | null;
  distance_km: number | null; duration_min: number | null; avg_hr: number | null;
  calories: number | null; elev_gain: number;
  max_speed_ms?: number | null; swolf?: number | null;
}
export interface ActivitiesDeep {
  monthly: MonthSports[];
  kite: { sessions: KiteSession[] };
  all: ActivityRow[];
}

/** Deep activities data from /api/activities/deep. */
export function useActivitiesDeep(range: string) {
  const [data, setData] = useState<ActivitiesDeep | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<ActivitiesDeep>(`/api/activities/deep?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Recent route GPS paths (for SVG route thumbnails) ----
export interface RoutePoint { lat: number; lng: number }
export interface RouteItem {
  activity_id: string; date: string; name: string | null;
  distance_km: number | null; duration_s: number | null; gps_points: RoutePoint[];
}

/** Recent runs with GPS paths from /api/running/recent-routes (route thumbnails). */
export function useRecentRoutes() {
  const [data, setData] = useState<RouteItem[]>([]);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<RouteItem[]>("/api/running/recent-routes")
      .then((d) => alive && setData(Array.isArray(d) ? d : []))
      .catch(() => {});
    return () => { alive = false; };
  }, [reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Route heatmap: many run GPS paths overlaid (12mo) ----
/** Each route is an array of [lng, lat] points (GeoJSON order). */
export type HeatRoute = [number, number][];

/** Recent run routes (up to ~40 over 12 months) from /api/running/heatmap,
 *  overlaid as a dependency-free multi-polyline "heatmap" on mobile. */
export function useRunHeatmap() {
  const [routes, setRoutes] = useState<HeatRoute[]>([]);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ routes: HeatRoute[] }>("/api/running/heatmap")
      .then((d) => alive && setRoutes(Array.isArray(d?.routes) ? d.routes : []))
      .catch(() => {});
    return () => { alive = false; };
  }, [reload]);
  return { routes, refetch: () => setReload((n) => n + 1) };
}

// ---- HR-vs-pace scatter points ----
export interface HrPacePoint { date: string; name: string | null; pace: number | null; hr: number | null; distance: number | null }

/** Per-run pace/HR points from /api/running/hr-pace (for the scatter). */
export function useHrPace(range: string) {
  const [data, setData] = useState<{ points: HrPacePoint[] } | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ points: HrPacePoint[] }>(`/api/running/hr-pace?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Per-km split analysis + fastest splits ----
export interface KmSplit { km: number; runs: number | string; avg_pace: number | null; avg_hr: number | null; avg_cadence: number | null; fast_pace: number | null; slow_pace: number | null }
export interface BestSplit { km: number; pace: number; date: string; activity_name: string | null }
export interface RunningSplits { perKm: KmSplit[]; best: BestSplit[] }

/** Per-km split analysis + fastest splits from /api/running/splits. */
export function useRunningSplits(range: string) {
  const [data, setData] = useState<RunningSplits | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<RunningSplits>(`/api/running/splits?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Strength-training data (volume, stats, recent, top exercises) ----
export interface WorkoutSummary {
  stats: {
    total_workouts: number | string;
    training_days: number | string;
    avg_duration_min: number | string | null;
    avg_exercises: number | string | null;
  } | null;
  weeklyVolume: { week: string; total_volume: number | string }[];
  recent: { id: string; title: string; start_time: string; exercise_count: number; duration_min: number | null; volume: number }[];
  topExercises: { name: string; sessions: number }[];
}

/** Strength-training summary from /api/workouts/summary. */
export function useWorkoutsSummary(range: string) {
  const [data, setData] = useState<WorkoutSummary | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<WorkoutSummary>(`/api/workouts/summary?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Workout insights (muscle / PRs / calendar / frequency / HR / program) ----
export interface TopExerciseRich {
  exercise: string; workout_count: number | string;
  best_weight: number | string | null; avg_weight: number | string | null;
  last_performed: string | null; recent_weights: number[];
}
export interface WorkoutInsights {
  topExercises: TopExerciseRich[];
  programSplit: { program: string; sessions: number | string; avg_duration: number | string | null }[];
  prs: { exercise: string; pr_weight: number | string; reps_at_pr: number | string | null }[];
  hrTrend: { date: string; avg_hr: number | string | null; max_hr: number | string | null; title: string; duration_min: number | string | null }[];
  monthlyMuscle: { month: string; muscle_group: string; volume: number | string }[];
  calendar: { day: string; program: string | null }[];
}

/** Page-only workout SQL exposed as JSON from /api/workouts/insights. */
export function useWorkoutInsights(range: string) {
  const [data, setData] = useState<WorkoutInsights | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<WorkoutInsights>(`/api/workouts/insights?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Per-workout timelines for the clickable summary-stat cards (web parity) ----
export interface TimelinePoint { date: string; value: number; label?: string }
export interface WorkoutTimeline {
  cumulative: TimelinePoint[];
  duration: TimelinePoint[];
  calories: TimelinePoint[];
  monthly: TimelinePoint[];
}
/** Per-workout duration/calories/count series from /api/workouts/timeline. */
export function useWorkoutTimeline() {
  const [data, setData] = useState<WorkoutTimeline | null>(null);
  useEffect(() => {
    let alive = true;
    fetchJson<WorkoutTimeline>("/api/workouts/timeline")
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return { data };
}

// ---- Per-muscle activation for the Workouts anatomical body map (web parity) ----
export interface MuscleMetric { primary: number; secondary: number; total: number }
export interface BodyMapData {
  volume: Record<string, MuscleMetric>;
  sets: Record<string, MuscleMetric>;
  reps: Record<string, MuscleMetric>;
  exercises: Record<string, MuscleMetric>;
}
/** Per-muscle volume/sets/reps/session maps from /api/workouts/bodymap. */
export function useBodyMap(range: string) {
  const [data, setData] = useState<BodyMapData | null>(null);
  useEffect(() => {
    let alive = true;
    fetchJson<BodyMapData>(`/api/workouts/bodymap?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range]);
  return { data };
}

// ---- Per-night sleep data (stages, score, sleep HR, SpO2) for the sleep dashboard ----
export interface SleepNight {
  date: string;
  total: number | null; deep: number | null; light: number | null; rem: number | null; awake: number | null;
  score: number | null; hr: number | null; spo2: number | null;
}
export interface SleepSummary {
  trend: SleepNight[];
  stats: {
    nights: number;
    avg_hours: number | null; avg_score: number | null;
    avg_deep_pct: number | null; avg_rem_pct: number | null;
    avg_sleep_hr: number | null; avg_spo2: number | null;
  };
  lastNight: SleepNight | null;
}

/** Per-night sleep stages + score + sleep HR/SpO2 from /api/sleep/summary. */
export function useSleepSummary(range: string) {
  const [data, setData] = useState<SleepSummary | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<SleepSummary>(`/api/sleep/summary?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- HRV + training-readiness (recovery vitals) ----
export interface HrvPoint { date: string; weekly_avg: number | null; last_night_avg: number | null; status: string | null }
export interface ReadinessPoint {
  date: string; score: number | null; level: string | null;
  hrv_pct: number | null; stress_pct: number | null; acwr_pct: number | null;
  recovery_pct: number | null; sleep_history_pct: number | null;
  sleep_score_pct?: number | null; hrv_feedback?: string | null;
}
export interface RecoverySummary {
  hrv: { trend: HrvPoint[]; latest: HrvPoint | null };
  readiness: { trend: ReadinessPoint[]; latest: ReadinessPoint | null };
}

/** HRV + training-readiness from /api/recovery/summary. */
export function useRecoverySummary(range: string) {
  const [data, setData] = useState<RecoverySummary | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<RecoverySummary>(`/api/recovery/summary?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Blood-oxygen (SpO2) + respiration trends ----
export interface Spo2Point { date: string; avg_spo2: number | null; low_spo2: number | null; sleep_spo2: number | null }
export interface RespPoint { date: string; awake_resp: number | null; sleep_resp: number | null; low_resp: number | null; high_resp: number | null }
export interface Respiratory {
  spo2: { trend: Spo2Point[]; latest: Spo2Point | null };
  respiration: { trend: RespPoint[]; latest: RespPoint | null };
}

/** SpO2 + respiration trends from /api/sleep/respiratory. */
export function useRespiratory(range: string) {
  const [data, setData] = useState<Respiratory | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<Respiratory>(`/api/sleep/respiratory?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Sleep schedule + regularity (bedtime/wake variability) ----
export interface SchedulePoint { date: string; bedtimeHour: number; wakeHour: number; durationHour: number }
export interface SleepScheduleData {
  schedule: SchedulePoint[];
  regularity: {
    avg_bedtime: number; avg_waketime: number; avg_duration: number;
    bedtime_stddev: number; waketime_stddev: number; duration_stddev: number;
    regularity_score: number | null;
  } | null;
}

/** Sleep schedule + regularity from /api/sleep/schedule. */
export function useSleepSchedule(range: string) {
  const [data, setData] = useState<SleepScheduleData | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<SleepScheduleData>(`/api/sleep/schedule?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Weekday vs weekend sleep ----
export interface DayTypeSleep { avg_hours: number | null; avg_score: number | null; avg_deep_pct: number | null; nights: number | string }
export interface WeekdayWeekend { weekday: DayTypeSleep | null; weekend: DayTypeSleep | null }

/** Weekday vs weekend sleep comparison from /api/sleep/weekday-weekend. */
export function useWeekdayWeekend(range: string) {
  const [data, setData] = useState<WeekdayWeekend | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<WeekdayWeekend>(`/api/sleep/weekday-weekend?range=${range}`)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [range, reload]);
  return { data, refetch: () => setReload((n) => n + 1) };
}

// ---- Training computation graph (nodes → the mobile pace-computation breakdown) ----
export interface GraphNode {
  id: string; label: string; value: number | null;
  /** Web's graph carries these too (soma#794): the column the node sits in, its unit, and the
   *  tooltip text (short explanation, formula, source) the DAG shows on hover/tap. */
  column?: string; unit?: string; color?: string;
  tooltip?: { short: string; formula?: string; source?: string; inputs?: string[] };
}
/** A weighted edge in the readiness/pace computation graph (signal → factor). */
export interface GraphEdge { from: string; to: string; weight: number }
/** A hard readiness override (sleep < 5h, Body Battery < 25, HRV/majority flags). */
export interface TrainingOverride { rule: string; triggered: boolean; message: string; severity: "red" | "yellow" }

/** The computation-graph nodes keyed by id (readiness_factor, tsb, adjusted_pace, …),
 *  the weighted edges (which signal drives each factor), plus the TRIGGERED
 *  hard-override banners (forced RED / YELLOW safety rails). */
export function useTrainingGraph(date: string) {
  const [nodes, setNodes] = useState<Record<string, GraphNode>>({});
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [overrides, setOverrides] = useState<TrainingOverride[]>([]);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ graph?: { nodes?: GraphNode[]; edges?: GraphEdge[]; overrides?: TrainingOverride[] }; nodes?: GraphNode[] }>(`/api/training/graph?date=${date}`)
      .then((d) => {
        if (!alive) return;
        const arr = d.graph?.nodes ?? d.nodes ?? [];
        const map: Record<string, GraphNode> = {};
        for (const nd of arr) map[nd.id] = nd;
        setNodes(map);
        setEdges(d.graph?.edges ?? []);
        setOverrides((d.graph?.overrides ?? []).filter((o) => o.triggered));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [date, reload]);
  return { nodes, edges, overrides, refetch: () => setReload((n) => n + 1) };
}

export function useSomaPlan(date: string) {
  const [data, setData] = useState<SomaPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Loading is derived from a request key (react-hooks/set-state-in-effect).
  const key = `${date}|${reload}`;
  const [settled, setSettled] = useState<string | null>(null);
  const loading = settled !== key;
  useEffect(() => {
    let alive = true;
    fetchJson<SomaPlan>(`/api/nutrition/plan?date=${date}`)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)))
      .finally(() => alive && setSettled(key));
    return () => { alive = false; };
  }, [date, key]);
  return { data, loading, error, refetch: () => setReload((n) => n + 1) };
}

export interface Preset {
  id: string;
  name: string;
  meal_slot: string | null;
  total_calories: number;
  total_protein: number;
  total_carbs: number;
  total_fat: number;
  total_fiber: number;
  /** Raw preset blob `{ items:[{ingredient_id,grams}], calories,... }` — the
   *  presets endpoint returns it; used by the scale/customize panel to show the
   *  scaled ingredient list and to seed a compose meal. */
  items?: unknown;
  tags?: string[] | null;
}

/** The `{ingredient_id, grams}` list inside a preset's items blob. */
export function presetItems(p: Preset): { ingredient_id: string; grams: number }[] {
  const blob = p.items as unknown;
  const arr = Array.isArray(blob)
    ? blob
    : blob && typeof blob === "object"
      ? (blob as { items?: unknown }).items
      : null;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((it) => ({ ingredient_id: String((it as { ingredient_id?: unknown })?.ingredient_id ?? ""), grams: Number((it as { grams?: unknown })?.grams) || 0 }))
    .filter((it) => it.ingredient_id);
}

/** A preset's base (1x) macros — from the items blob when present, else the
 *  stored flat totals. Scale by the portion multiplier for the live preview. */
export function presetBaseMacros(p: Preset): { calories: number; protein: number; carbs: number; fat: number; fiber: number } {
  const blob = p.items as { calories?: unknown; protein?: unknown; carbs?: unknown; fat?: unknown; fiber?: unknown } | null;
  if (blob && typeof blob === "object" && !Array.isArray(blob) && blob.calories != null) {
    return {
      calories: Number(blob.calories) || 0, protein: Number(blob.protein) || 0,
      carbs: Number(blob.carbs) || 0, fat: Number(blob.fat) || 0, fiber: Number(blob.fiber) || 0,
    };
  }
  return {
    calories: Number(p.total_calories) || 0, protein: Number(p.total_protein) || 0,
    carbs: Number(p.total_carbs) || 0, fat: Number(p.total_fat) || 0, fiber: Number(p.total_fiber) || 0,
  };
}

/** soma's saved preset meals (log-meal is preset-based, not free-food search). */
/** A raw ingredient from the catalog (per-100g macros). */
export interface Ingredient {
  id: string; name: string; category: string;
  calories_per_100g: number; protein_per_100g: number; carbs_per_100g: number; fat_per_100g: number; fiber_per_100g: number;
  unit?: string | null; grams_per_unit?: number | null; unit_step?: number | null;
  /** Cookable/raw ingredient (drives the day's prep list). */
  is_raw?: boolean;
  /** Cooked weight = raw grams x ratio (e.g. rice absorbs water, meat loses it). */
  raw_to_cooked_ratio?: number | null;
  /** Where the macros came from ("usda", "off", "claude" = an estimate) and how sure the source was (soma#932). */
  source?: string | null;
  confidence?: number | null;
  /** How the catalog has been used: meal-log count and last date, preset meals naming it. Pickers show used first. */
  use_count?: number | null;
  last_used?: string | null;
  in_presets?: number | null;
  is_favorite?: boolean | null;
}
/** Macros for `grams` of an ingredient (linear per-100g scaling). */
export function ingredientMacros(ing: Ingredient, grams: number) {
  const f = (Number(grams) || 0) / 100;
  return {
    calories: (Number(ing.calories_per_100g) || 0) * f,
    protein: (Number(ing.protein_per_100g) || 0) * f,
    carbs: (Number(ing.carbs_per_100g) || 0) * f,
    fat: (Number(ing.fat_per_100g) || 0) * f,
    fiber: (Number(ing.fiber_per_100g) || 0) * f,
  };
}

// Portion helpers (count units and raw/cooked weights) from macro-engine-core, the same functions the
// web uses, so the app's compose editors cannot drift from it.
export { isCountBased, countToGrams, gramsToCount, rawToCooked, cookedToRaw, hasRawCookedToggle } from "macro-engine-core";

export interface RebalanceChange { slot: string; ingredient: string; from: number; to: number }
/** Redistribute grams across the unlocked slots after `changedSlot` to hit the
 *  day's calorie target (web /api/nutrition/rebalance). Returns the applied
 *  changes (empty when nothing moved, the plan is met, or the write is denied). */
export async function rebalanceMeals(date: string, changedSlot: string, lockedSlots: string[]): Promise<RebalanceChange[]> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/rebalance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ date, changedSlot, lockedSlots }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.changes) ? (data.changes as RebalanceChange[]) : [];
  } catch {
    return [];
  }
}

export interface ComposeItem { ingredient_id: string; name: string; grams: number; calories: number; protein: number; carbs: number; fat: number; fiber: number }
/** A row the server removed, whole, so it can be put back. */
export type LogRow = { id: number; [column: string]: unknown };
/** The id of the row a log call wrote, or null when it was not written. */
const newId = async (res: Response): Promise<number | null> => (res.ok ? ((await res.json()) as { id?: number }).id ?? null : null);
/** Takes a change to the log back (#1375): puts removed rows back, and removes the meals the action had added. */
export async function restoreLog(change: { meals?: LogRow[]; drinks?: LogRow[]; remove_meals?: number[] }): Promise<boolean> {
  return (await callJson("/api/nutrition/restore", post(change), (n) => `Could not take it back (${n}).`)).ok;
}

/** Log a meal composed from raw ingredients into a slot. */
export async function logComposedMeal(date: string, slot: string, items: ComposeItem[]): Promise<number | null> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/log-meal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ date, meal_slot: slot, source: "compose", items }),
    });
    return newId(res);
  } catch {
    return null;
  }
}

/** A meal eaten lately in a slot (#1293): `id` is the logged meal to log again. */
export interface RecentMeal {
  id: number; slot: string; name: string; lastDate: string; count: number;
  calories: number; protein: number; carbs: number; fat: number; fiber: number;
}
/** The recent meals per slot (web /api/nutrition/recent-meals). Read again whenever `version` changes. */
export function useRecentMeals(version: unknown): Record<string, RecentMeal[]> {
  const [slots, setSlots] = useState<Record<string, RecentMeal[]>>({});
  useEffect(() => {
    let alive = true;
    fetchJson<{ slots?: Record<string, RecentMeal[]> }>("/api/nutrition/recent-meals")
      .then((d) => alive && setSlots(d.slots ?? {}))
      .catch(() => { /* the slot cards work without them */ });
    return () => { alive = false; };
  }, [version]);
  return slots;
}
/** Log a meal again, the same foods and portions, on this date and slot. */
export async function logMealAgain(id: number, date: string, slot: string): Promise<number | null> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/recent-meals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ id, date, meal_slot: slot }),
    });
    return newId(res);
  } catch {
    return null;
  }
}

/** Mark an ingredient as a favourite, or take the mark off (#1293). */
export async function setFavourite(id: string, favourite: boolean): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/ingredients/favourite`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ id, favourite }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Save a composed meal as a reusable preset (web /api/nutrition/presets POST). */
export async function savePreset(
  name: string,
  items: ComposeItem[],
  slot: string,
  totals: { calories: number; protein: number; carbs: number; fat: number; fiber: number },
): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/presets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({
        name,
        items: items.map((i) => ({ ingredient_id: i.ingredient_id, grams: i.grams })),
        slot,
        totals,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function usePresets() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ presets: Preset[]; ingredients: Ingredient[] }>("/api/nutrition/presets")
      .then((d) => alive && (setPresets(d.presets ?? []), setIngredients(d.ingredients ?? []), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => { alive = false; };
  }, [tick]);
  /** Refetch — e.g. after a researched ingredient is confirmed into the catalog. */
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { presets, ingredients, error, reload };
}

/* ---- T3a ingredient research: propose from USDA (local table) + Open Food Facts, confirm before use ---- */
export interface IngredientProposal {
  id: number; name: string; brand?: string | null;
  calories_per_100g: number | null; protein_per_100g: number | null; carbs_per_100g: number | null;
  fat_per_100g: number | null; fiber_per_100g: number | null;
  source: string; source_id: string; source_url: string; confidence: number; rationale: string; flags: string[];
}
export async function researchIngredient(query: string): Promise<{ query: string; proposals: IngredientProposal[]; warnings: string[]; known: { id: string; name: string } | null }> {
  const r = await fetch(`${API_BASE}/api/nutrition/ingredients/research`, {
    method: "POST", headers: { "Content-Type": "application/json", ...AUTH_HEADERS }, body: JSON.stringify({ query }),
  });
  const j = (await r.json().catch(() => ({}))) as { error?: string; query?: string; proposals?: IngredientProposal[]; warnings?: string[]; known?: { id: string; name: string } | null };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { query: j.query ?? query, proposals: j.proposals ?? [], warnings: j.warnings ?? [], known: j.known ?? null };
}
/** The third source (soma#933): the local Claude Code estimates a food neither table has. Slow (10-30 s);
 *  the answer is a proposal marked as an estimate (source "claude", flag "estimated", capped confidence). */
export async function estimateIngredient(query: string, notes?: string): Promise<{ query: string; proposal: IngredientProposal; warnings: string[] }> {
  const r = await fetch(`${API_BASE}/api/nutrition/ingredients/estimate`, {
    method: "POST", headers: { "Content-Type": "application/json", ...AUTH_HEADERS }, body: JSON.stringify({ query, notes }),
  });
  const j = (await r.json().catch(() => ({}))) as { error?: string; query?: string; proposal?: IngredientProposal; warnings?: string[] };
  if (!r.ok || !j.proposal) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { query: j.query ?? query, proposal: j.proposal, warnings: j.warnings ?? [] };
}
export interface ConfirmIngredientBody {
  proposal_id: number; id: string; name: string; category: string; is_raw: boolean;
  unit?: string; grams_per_unit?: number | null; raw_to_cooked_ratio?: number | null; shrink_priority?: number;
  calories_per_100g: number; protein_per_100g: number; carbs_per_100g: number; fat_per_100g: number; fiber_per_100g: number;
  update_existing?: boolean;
}
export async function confirmIngredient(body: ConfirmIngredientBody): Promise<{ ok: boolean; status: number; ingredient?: Ingredient; error?: string; presets_using?: { id: string; name: string }[] }> {
  const r = await fetch(`${API_BASE}/api/nutrition/ingredients/confirm`, {
    method: "POST", headers: { "Content-Type": "application/json", ...AUTH_HEADERS }, body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; ingredient?: Ingredient; error?: string; presets_using?: { id: string; name: string }[] };
  return { ok: r.ok && Boolean(j.ok), status: r.status, ingredient: j.ingredient, error: j.error, presets_using: j.presets_using };
}

export interface Drink {
  key: string;
  name: string;
  calories_per_100ml: number;
  alcohol_pct: number;
  default_ml: number;
}

/** soma's drink catalog (alcohol tracking). */
export function useDrinks() {
  const [drinks, setDrinks] = useState<Drink[]>([]);
  useEffect(() => {
    let alive = true;
    fetchJson<{ drinks: Record<string, Omit<Drink, "key">> }>("/api/nutrition/log-drink")
      .then((d) =>
        alive && setDrinks(Object.entries(d.drinks ?? {}).map(([key, v]) => ({ key, ...v }))))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return { drinks };
}

/** Log a drink (quantity of the drink's default serving). Returns true on success. */
export async function logDrink(date: string, drinkType: string, quantity = 1): Promise<number | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/log-drink`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ date, drink_type: drinkType, quantity }),
  });
  return newId(res);
}

/** Delete a previously-logged drink by its row id. */
export async function deleteDrink(id: number): Promise<{ row: LogRow | null } | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/log-drink?id=${id}`, {
    method: "DELETE",
    headers: { ...AUTH_HEADERS },
  });
  return res.ok ? ((await res.json()) as { row: LogRow | null }) : null;
}

/** Body-composition trajectory: weigh-ins, smoothed + trend + goal projections,
 *  and cumulative-deficit pacing. Feeds the nutrition Trend tab charts. */
export interface BodyCompProfile {
  currentWeight: number; currentBf: number;
  latestActualWeight?: number | null; latestActualBf?: number | null;
  targetWeight: number; targetBf: number; targetDate?: string | null;
  deficit: number; onTrack?: boolean;
  trendSlope?: number; daysRemaining?: number; weeklyRate?: number;
  totalActualDeficit?: number; realisticDate?: string | null;
  fatToLose?: number; requiredDeficit?: number; avgActualDeficit?: number;
  targetDatePassed?: boolean;
  /** The calories one kilogram counts as, and a line that says so. Missing from a server older than #1343. */
  energyDensity?: { kcalPerKg: number; source: "measured" | "standard"; text: string };
  /** The window every summed deficit number refers to (#728): counted days only, gaps > 7 d break it. */
  window?: { start: string | null; end: string | null; countedDays: number; active: boolean; label: string; estimate?: string | null };
}
export interface BodyComp {
  profile: BodyCompProfile;
  weights: { date: string; weight: number; smoothed: number; bf: number; smoothedBf: number }[];
  goalLine: { date: string; weight: number; bf: number }[];
  trendPrediction: { date: string; weight: number; bf: number }[];
  dailyDeficits: {
    date: string; deficit: number; cumulative: number | null; goalPace: number | null; closed: boolean; isToday: boolean;
    bmr?: number; dailyActivity?: number; runCal?: number; gymCal?: number; totalBurn?: number; consumed?: number;
    coverage?: number | null; counted?: boolean; inWindow?: boolean;
    source?: DaySource; intervalStart?: string | null; intervalEnd?: string | null;
  }[];
  goalDeficit: number;
}
export function useBodyComp(enabled: boolean) {
  const [data, setData] = useState<BodyComp | null>(null);
  // Loading while enabled and the one request has neither answered nor failed.
  const [settled, setSettled] = useState(false);
  const loading = enabled && data == null && !settled;
  useEffect(() => {
    if (!enabled || data) return;
    let alive = true;
    fetchJson<BodyComp>("/api/nutrition/body-comp")
      .then((d) => alive && setData(d))
      .catch(() => {})
      .finally(() => alive && setSettled(true));
    return () => { alive = false; };
  }, [enabled, data]);
  return { data, loading };
}

/** Close (finalize) a day. Returns the resulting status ("closed" | "already_closed"). */
export async function closeDay(date: string): Promise<string | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/close-day`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ date }),
  });
  if (!res.ok) return null;
  const d = (await res.json()) as { status?: string };
  return d.status ?? null;
}

/** Reopen a previously-closed day so meals can be edited again. */
export async function reopenDay(date: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/nutrition/reopen-day`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ date }),
  });
  return res.ok;
}

/** Copy all meals from one day to another (used for "Copy yesterday"). Answers what it added and what it replaced. */
export async function copyDay(fromDate: string, toDate: string): Promise<{ added: number[]; replaced: LogRow[] } | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/copy-day`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ from_date: fromDate, to_date: toDate }),
  });
  if (!res.ok) return null;
  const d = (await res.json()) as { added?: number[]; replaced?: LogRow[] };
  return { added: d.added ?? [], replaced: d.replaced ?? [] };
}


/** Update the day's activity plan (drives the burn calc): run on/off + which
 *  gym workouts count + expected steps + ad-hoc planned-run km. */
export async function setActivity(
  date: string,
  opts: { run_enabled?: boolean; selected_workouts?: string[]; expected_steps?: number; planned_run_km?: number | null },
): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/activity-select`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ date, ...opts }),
    });
    return res.ok;
  } catch {
    return false; // network error — keep the optimistic local state, drop the "saving…"
  }
}

/** Gym routines with their average burned calories (for the activity chips). */
export interface WorkoutCalorie { hevy_title: string; avg_calories: number }
export function useWorkoutCalories() {
  const [routines, setRoutines] = useState<WorkoutCalorie[]>([]);
  useEffect(() => {
    let alive = true;
    fetchJson<{ routines: WorkoutCalorie[] }>("/api/nutrition/workout-calories")
      .then((d) => alive && setRoutines(d.routines ?? []))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return routines;
}

/** Log a preset meal into a slot. Returns true on success. */
export async function logPresetMeal(
  date: string,
  slot: string,
  preset: Preset,
  portion = 1,
): Promise<number | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/log-meal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({
      date,
      meal_slot: slot,
      preset_meal_id: preset.id,
      portion_multiplier: portion,
      // The web sends the preset's items too; without them the row cannot be named and the prep
      // list cannot count its raw ingredients (soma#857).
      items: presetItems(preset),
      preset_macros: {
        calories: preset.total_calories,
        protein: preset.total_protein,
        carbs: preset.total_carbs,
        fat: preset.total_fat,
        fiber: preset.total_fiber,
      },
    }),
  });
  return newId(res);
}

/** Delete a logged meal by its id. */
export async function deleteMeal(mealId: number): Promise<{ row: LogRow | null } | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/log-meal?id=${mealId}`, {
    method: "DELETE",
    headers: AUTH_HEADERS,
  });
  return res.ok ? ((await res.json()) as { row: LogRow | null }) : null;
}

/** Log a meal from manually-entered macros (no preset). Mirrors web "Quick add". */
export async function quickAddMeal(
  date: string,
  slot: string,
  m: { name: string; calories: number; protein: number; carbs: number; fat: number },
): Promise<number | null> {
  const res = await fetch(`${API_BASE}/api/nutrition/log-meal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({
      date,
      meal_slot: slot,
      source: "quick_add",
      items: [{
        ingredient_id: `custom_${Date.now()}`,
        grams: 0,
        calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: 0,
        name: m.name || "Custom food",
      }],
      calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: 0,
    }),
  });
  return newId(res);
}

/** Toggle skip for a meal slot (skips + clears its meals, or un-skips). Mirrors web "Skip". */
export async function skipSlot(date: string, slot: string, skipped: boolean): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/nutrition/skip-slot`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ date, slot, skipped }),
  });
  return res.ok;
}

// ── Nutrition onboarding (setup wizard) ──────────────────────────────────────
export interface OnboardBootstrap {
  tdee: number;
  weight_kg: number;
  garmin_bf_pct: number | null;
  height_cm: number | null;
  age: number | null;
  sex: string | null;
  vo2max: number | null;
  estimated_bf_pct: number | null;
  exercise_stats: { name: string; recent: number; total: number; template_id: string }[];
}
export interface OnboardForm {
  weight_kg: number; height_cm: number; age: number; sex: string; vo2max: number | null;
  estimated_bf_pct: number; target_bf_pct: number | null; target_date: string | null;
  tdee_estimate: number; daily_deficit: number;
  sentinel_exercises: { slot: string; exercise_name: string }[];
}

/** Whether a nutrition profile exists; if not, the bootstrap to seed the setup
 *  wizard (GET /api/nutrition/onboard returns {profile} or {profile:null,bootstrap}). */
export function useOnboard() {
  const [state, setState] = useState<{ loading: boolean; hasProfile: boolean; bootstrap: OnboardBootstrap | null }>({ loading: true, hasProfile: false, bootstrap: null });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    fetchJson<{ profile: unknown; bootstrap?: OnboardBootstrap }>("/api/nutrition/onboard")
      .then((d) => { if (alive) setState({ loading: false, hasProfile: !!d.profile, bootstrap: d.bootstrap ?? null }); })
      // Fail safe: never block the dashboard on an onboarding-probe error.
      .catch(() => { if (alive) setState({ loading: false, hasProfile: true, bootstrap: null }); });
    return () => { alive = false; };
  }, [reload]);
  return { ...state, refetch: () => setReload((n) => n + 1) };
}

/** Save the nutrition profile from the setup wizard (POST /api/nutrition/onboard). */
export async function submitOnboard(form: OnboardForm): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/onboard`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify(form),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Today's date as YYYY-MM-DD in the device's local timezone. */
export function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The diet mode, its number for each mode, and the safety rails (#1334; /api/nutrition/mode). */
export async function getDietMode(): Promise<ModeResponse | null> {
  try {
    return await fetchJson<ModeResponse>("/api/nutrition/mode");
  } catch {
    return null;
  }
}

/** Switch the diet mode, or set one mode's number. The answer is the new state, or the refusal in words. */
export async function changeDietMode(
  change: { mode: string } | { mode: string; value: number },
): Promise<{ ok: true; data: ModeResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/mode`, {
      method: "value" in change ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify(change),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return { ok: false, error: body.error ?? `The server answered ${res.status}` };
    return { ok: true, data: body as unknown as ModeResponse };
  } catch {
    return { ok: false, error: "Could not reach soma" };
  }
}

/** An answer, or the refusal in the server's words (or `failed`'s, when the server gave none). */
export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * One request to a nutrition route of the phase 6 cards (#1344). A refusal comes back in the
 * server's own words, as on the web cards. A read is tried twice, like fetchJson, because a cold
 * server can fail the first one.
 */
async function callJson<T>(path: string, init: RequestInit | undefined, failed: (status: number) => string, retries = init?.method ? 0 : 1): Promise<Answer<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...AUTH_HEADERS },
    });
    const body = (await res.json().catch(() => ({}))) as { error?: unknown };
    if (res.ok) return { ok: true, data: body as T };
    if (res.status >= 500 && retries > 0) return callJson<T>(path, init, failed, retries - 1);
    return { ok: false, error: typeof body.error === "string" ? body.error : failed(res.status) };
  } catch {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 600));
      return callJson<T>(path, init, failed, retries - 1);
    }
    return { ok: false, error: "Could not reach soma" };
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

/** The day's water and sodium (/api/nutrition/hydration). */
export function getWaterDay(date: string): Promise<Answer<HydrationDay>> {
  return callJson(`/api/nutrition/hydration?date=${date}`, undefined, (s) => `Could not read the water log (${s})`);
}

/** Log one drink of water, coffee or tea, with any sodium added to it. */
export function logWater(drink: { kind: DrinkKind; volume_ml: number; sodium_mg: number; date: string }): Promise<Answer<unknown>> {
  return callJson("/api/nutrition/hydration", post(drink), (s) => `Could not log the drink (${s})`);
}

export function removeWater(id: number): Promise<Answer<unknown>> {
  return callJson(`/api/nutrition/hydration?id=${id}`, { method: "DELETE" }, (s) => `Could not remove the drink (${s})`);
}

/** The diet mode and the open injury's guidance (/api/nutrition/injury). */
export function getInjury(): Promise<Answer<InjuryState>> {
  return callJson("/api/nutrition/injury", undefined, (s) => `Could not read the injury (${s})`);
}

/** Log an injury. Any open one is marked recovered. */
export function reportInjury(injury: { type: InjuryType; injury_date: string; notes: string }): Promise<Answer<unknown>> {
  return callJson("/api/nutrition/injury", post(injury), (s) => `Could not save (${s})`);
}

export function markInjuryRecovered(): Promise<Answer<unknown>> {
  return callJson("/api/nutrition/injury", { method: "DELETE" }, (s) => `Could not save (${s})`);
}

/** The race taper's guidance for a day, null outside the taper and the week after the race. */
export async function getTaper(date: string): Promise<Taper | null> {
  const r = await callJson<{ taper: Taper | null }>(`/api/nutrition/taper?date=${date}`, undefined, (s) => `Could not read the taper (${s})`);
  return r.ok ? r.data.taper : null;
}

/** The morning check-in for a day (/api/nutrition/checkin). */
export function getCheckin(date: string): Promise<Answer<CheckinDay>> {
  return callJson(`/api/nutrition/checkin?date=${date}`, undefined, (s) => `Could not reach the check-in (${s})`);
}

/** Save the morning's four answers, and the day before's effort when given. The answer is the day. */
export function saveCheckin(answers: CheckinAnswers & { rpe: number | null; date: string }): Promise<Answer<CheckinDay>> {
  return callJson("/api/nutrition/checkin", post(answers), (s) => `Could not reach the check-in (${s})`);
}

/** Save the monthly screening's answers, or skip it. Either way the next offer is a month later. */
export function saveScreening(
  body: { skipped: true } | { little_interest: number; feeling_down: number; scoff: Record<ScoffKey, boolean> },
): Promise<Answer<ScreeningResult>> {
  return callJson("/api/nutrition/screening", post(body), (s) => `Could not reach the check-in (${s})`);
}

/** The body composition, the last 10 measurements and the water in the weight (/api/nutrition/body-fat). */
export function getBodyFat(): Promise<Answer<BodyFatAnswer>> {
  return callJson("/api/nutrition/body-fat", undefined, (s) => `Could not reach body fat (${s})`);
}

export function addBodyFatMeasurement(body: Record<string, unknown>): Promise<Answer<{ id: number; bodyFatPct: number }>> {
  return callJson("/api/nutrition/body-fat", post(body), (s) => `Could not reach body fat (${s})`);
}

export function removeBodyFatMeasurement(id: number): Promise<Answer<unknown>> {
  return callJson(`/api/nutrition/body-fat?id=${id}`, { method: "DELETE" }, (s) => `Could not reach body fat (${s})`);
}

/** The last 7 days' wrap-up (/api/nutrition/wrapup). */
export function getWeekReview(): Promise<Answer<WeekReview>> {
  return callJson("/api/nutrition/wrapup", undefined, (s) => `Could not read wrapup (${s})`);
}

/** The last 30, 60 or 90 days (/api/nutrition/progression). */
export function getWindowReview(days: WindowDays): Promise<Answer<WindowReview>> {
  return callJson(`/api/nutrition/progression?window=${days}`, undefined, (s) => `Could not read progression (${s})`);
}

/** The deficit streak and the milestones (/api/nutrition/milestones). */
export function getMilestones(): Promise<Answer<Milestones>> {
  return callJson("/api/nutrition/milestones", undefined, (s) => `Could not read milestones (${s})`);
}

/** The year so far (/api/nutrition/year-review). */
export function getYearReview(): Promise<Answer<YearReview>> {
  return callJson("/api/nutrition/year-review", undefined, (s) => `Could not read year-review (${s})`);
}

// ── Nutrition settings (#1375) ───────────────────────────────────────────────

/** The settings soma stores (web lib/nutrition-profile). Their labels, units and ranges are macro-engine-core's. */
export type NutritionProfile = Record<
  "target_bf_pct" | "target_date" | "estimated_bf_pct" | "daily_deficit" | "tdee_estimate" | "height_cm" | "sex",
  ProfileValue
>;
/** `values` is null before the nutrition setup. */
export function getNutritionProfile(): Promise<Answer<{ values: NutritionProfile | null }>> {
  return callJson("/api/nutrition/profile", undefined, (n) => `Could not read the settings (${n}).`);
}
/** The reminders, and what is already done today and needs none (#1376). */
export function getReminders(): Promise<Answer<{ reminders: Reminder[]; done_today: string[] }>> {
  return callJson("/api/nutrition/reminders", undefined, (n) => `Could not read the reminders (${n}).`);
}
export function saveReminder(id: string, to: { time?: string; enabled?: boolean }): Promise<Answer<{ reminders: Reminder[] }>> {
  return callJson("/api/nutrition/reminders", { method: "PATCH", body: JSON.stringify({ changes: [{ id, ...to }] }) }, (n) => `Could not save it (${n}).`);
}
/** Save one setting. A refused value answers why. */
export async function saveNutritionSetting(
  key: keyof NutritionProfile, value: ProfileValue,
): Promise<{ ok: true; values: NutritionProfile } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/nutrition/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ [key]: value }),
    });
    const d = (await res.json().catch(() => ({}))) as { values?: NutritionProfile; errors?: Record<string, string> };
    if (res.ok && d.values) return { ok: true, values: d.values };
    return { ok: false, error: d.errors?.[key] ?? d.errors?._ ?? `Could not save it (${res.status}).` };
  } catch {
    return { ok: false, error: "Could not reach soma" };
  }
}
