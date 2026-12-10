import type { Metadata } from "next";
import { TrainingDashboard } from "@/components/training-dashboard";
import { getDb } from "@/lib/db";
import {
  getLivePlan,
  getTrailingLoad,
  type LivePlan,
  type PlanDayWithPlan,
} from "@/lib/live-plan";
import type { Numeric } from "@/lib/json";
import { TrainingControls } from "@/components/training-controls";
import { PlanLifecycleCard } from "@/components/plan-lifecycle-card";
import { getPlanLifecycle } from "@/lib/live-plan";
import { projectVdotSeries, projectFitnessOnlySeries, DEFAULT_BANISTER, type DatedLoad } from "banister";
import { vdotFromHmSeconds } from "banister";
import { todayForRequest } from "@/lib/request-tz";
import { daysUntil } from "@/lib/date-range";

export const metadata: Metadata = { title: "Training" };
export const revalidate = 300;

/** Safe query wrapper — returns fallback on missing table or other DB error. */
/** A plan day as this page renders it: the live plan's row plus the plan's own header fields. */
type PagePlanDay = PlanDayWithPlan;

/** The fitted Banister parameters, as `banister_params` stores them. */
interface BanisterParamsRow {
  p0: Numeric;
  k1: Numeric;
  k2: Numeric;
  tau1: Numeric;
  tau2: Numeric;
  current_vdot: Numeric;
}

/** Any reference-history row: the reader below converts each column it needs. */
type ReferenceRow = Record<string, unknown>;

interface ActualRow {
  date: string;
  vo2max: Numeric;
  weight_kg: Numeric;
}

interface PmcRow {
  date: string;
  ctl: Numeric;
  daily_load: Numeric;
}

interface ReadinessRow {
  date: string;
  composite_score: Numeric;
}

async function safeQuery<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * The plan this page renders, gated by the live rule (#701). A plan whose race
 * was months ago and that has no sessions near today is DORMANT: it comes back
 * with no days and no race, plus the engagement object saying why, and the
 * page shows what Garmin actually observed instead of a phantom schedule.
 */
async function getPlanForPage(): Promise<{
  planDays: PagePlanDay[];
  raceInfo: { race_date: string; goal_time_seconds: number | null; plan_name: string | null } | null;
  live: LivePlan;
}> {
  const sql = getDb();
  const live = await getLivePlan(sql);
  if (!live.plan) return { planDays: [], raceInfo: null, live };
  const { plan } = live;
  const planDays = live.days.map((d) => ({
    ...d,
    plan_name: plan.plan_name,
    race_date: plan.race_date,
    goal_time_seconds: plan.goal_time_seconds,
  }));
  const raceInfo = plan.race_date
    ? { race_date: plan.race_date, goal_time_seconds: plan.goal_time_seconds, plan_name: plan.plan_name }
    : null;
  return { planDays, raceInfo, live };
}

async function getReadiness(today: string) {
  const sql = getDb();
  // Today's row only: readiness is about last night, so an older row is not a
  // fallback — with no row the card says "No readiness data" (#647).
  const rows = await safeQuery(
    () => sql`
      SELECT r.composite_score, r.traffic_light,
             h.training_readiness_score AS garmin_readiness_score,
             h.training_readiness_level AS garmin_readiness_level
      FROM daily_readiness r
      LEFT JOIN daily_health_summary h ON r.date = h.date
      WHERE r.date = ${today}
      LIMIT 1
    `,
    [],
  );
  return rows[0] || null;
}

async function getPMCLatest() {
  const sql = getDb();
  const rows = await safeQuery(
    () => sql`
      SELECT tsb FROM pmc_daily ORDER BY date DESC LIMIT 1
    `,
    [],
  );
  return rows[0] || null;
}

async function getFitnessLatest() {
  const sql = getDb();
  const rows = await safeQuery(
    () => sql`
      SELECT vo2max FROM fitness_trajectory
      WHERE vo2max IS NOT NULL
      ORDER BY date DESC LIMIT 1
    `,
    [],
  );
  return rows[0] || null;
}

async function getReferenceData() {
  // His calendar date on the device making this request, never the database's New York clock.
  const today = await todayForRequest();
  const sql = getDb();
  const [readinessHistory, fitnessHistory, weightHistory] = await Promise.all([
    safeQuery(
      () => sql`SELECT r.date::text as date, r.composite_score,
             h.training_readiness_score AS garmin_readiness_score
         FROM daily_readiness r
         LEFT JOIN daily_health_summary h ON r.date = h.date
         WHERE r.date >= ${today}::date - interval '14 days'
         ORDER BY r.date`,
      [],
    ),
    safeQuery(
      () => sql`SELECT date::text as date, efficiency_factor, decoupling_pct,
             race_prediction_seconds, vdot_adjusted
         FROM fitness_trajectory
         WHERE date >= ${today}::date - interval '30 days'
         ORDER BY date`,
      [],
    ),
    safeQuery(
      () => sql`SELECT date::text as date, weight_kg
         FROM fitness_trajectory
         WHERE weight_kg IS NOT NULL
         AND date >= ${today}::date - interval '14 days'
         ORDER BY date`,
      [],
    ),
  ]);
  // The charts read numbers; a driver may hand these back as strings, and a missing row is null.
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    readinessHistory: (readinessHistory as ReferenceRow[]).map((r) => ({
      date: String(r.date),
      composite_score: num(r.composite_score),
      garmin_readiness_score: num(r.garmin_readiness_score),
    })),
    fitnessHistory: (fitnessHistory as ReferenceRow[]).map((r) => ({
      date: String(r.date),
      efficiency_factor: num(r.efficiency_factor),
      decoupling_pct: num(r.decoupling_pct),
      race_prediction_seconds: num(r.race_prediction_seconds),
      vdot_adjusted: num(r.vdot_adjusted),
    })),
    weightHistory: (weightHistory as ReferenceRow[]).map((r) => ({
      date: String(r.date),
      weight_kg: num(r.weight_kg),
    })),
  };
}

async function getBanisterParams() {
  const sql = getDb();
  const rows = await safeQuery(
    () => sql`
      SELECT p0, k1, k2, tau1, tau2, current_vdot
      FROM banister_params ORDER BY fitted_at DESC LIMIT 1
    `,
    [],
  );
  return (rows[0] as BanisterParamsRow | undefined) || null;
}

async function getTrajectoryData(
  raceDate: string,
  banister: BanisterParamsRow | null,
  planDays: PagePlanDay[],
) {
  const sql = getDb();

  // Fetch actual VDOT, weight, plus CTL, daily loads, and readiness in parallel
  const [actuals, pmcRows, readinessRows] = await Promise.all([
    safeQuery(
      () => sql`
        SELECT date::text as date, vo2max, weight_kg
        FROM fitness_trajectory
        WHERE vo2max IS NOT NULL
        ORDER BY date
      `,
      [],
    ),
    safeQuery(
      () => sql`
        SELECT date::text as date, ctl, daily_load
        FROM pmc_daily
        ORDER BY date
      `,
      [],
    ),
    safeQuery(
      () => sql`
        SELECT date::text as date, composite_score
        FROM daily_readiness
        ORDER BY date
      `,
      [],
    ),
  ]);

  if (actuals.length === 0) return { trajectory: [], norms: { ctlMin: 0, ctlRange: 1, readinessMin: 0, readinessRange: 1, weightMin: 70, weightRange: 10 } };

  // Rest days come from the LIVE plan's days passed in (already gated by the
  // live rule), not from a raw status='active' join that would resurrect a
  // dormant plan's calendar (#701).
  const _restDatesSet = new Set(
    planDays.filter((d) => d.run_type === "rest").map((d) => d.day_date),
  );

  // Race-calibrated VDOT from Banister model — no Garmin fallback
  const banisterCurrentVdot = banister?.current_vdot ? Number(banister.current_vdot) : 0;
  const currentVo2 = banisterCurrentVdot;

  // UTC midnights, because each day's key below is read back with toISOString. Local midnights
  // put every key one day early on a server east of UTC, so the curve began a day before the
  // first reading and had no point on the race date (#1286).
  const start = new Date(actuals[0].date + "T00:00:00Z");
  const end = new Date(raceDate + "T00:00:00Z");

  const actualRows = actuals as ActualRow[];
  const pmc = pmcRows as PmcRow[];
  const readiness = readinessRows as ReadinessRow[];

  const actualMap = new Map(actualRows.map((a) => [a.date, Number(a.vo2max)]));
  const weightMap = new Map(
    actualRows.filter((a) => a.weight_kg != null).map((a) => [a.date, Number(a.weight_kg)]),
  );
  const ctlMap = new Map(pmc.map((r) => [r.date, Number(r.ctl)]));
  const readinessMap = new Map(readiness.map((r) => [r.date, Number(r.composite_score)]));

  // ── Banister projection using full historical loads ──
  // Use the raw p0 (historical baseline) with real loads from pmc_daily.
  // This reproduces the Python model's VDOT curve for all dates.
  const rawP0 = banister ? Number(banister.p0) : 0;
  const hasRawP0 = rawP0 > 0;
  const banisterParams = banister ? {
    p0: hasRawP0 ? rawP0 : currentVo2,
    k1: Number(banister.k1) || DEFAULT_BANISTER.k1,
    k2: Number(banister.k2) || DEFAULT_BANISTER.k2,
    tau1: Number(banister.tau1) || DEFAULT_BANISTER.tau1,
    tau2: Number(banister.tau2) || DEFAULT_BANISTER.tau2,
  } : { ...DEFAULT_BANISTER, p0: currentVo2 };

  const INTENSITY: Record<string, number> = {
    easy: 0.6, recovery: 0.5, tempo: 1.0, threshold: 1.0,
    intervals: 1.2, long: 0.8, race: 1.3, rest: 0,
  };

  // Build historical loads from pmc_daily (real data, EPOC-based units)
  const historicalLoadMap = new Map<string, number>();
  for (const r of pmc) {
    const load = Number(r.daily_load) || 0;
    if (load > 0) historicalLoadMap.set(r.date, load);
  }

  // Compute scale factor: plan loads use distance×intensity (0-15 range)
  // but actual loads are EPOC-based (100-500+ range). Scale plan loads to match.
  const recentActualLoads = [...historicalLoadMap.values()].slice(-30).filter(v => v > 0);
  const avgActualLoad = recentActualLoads.length > 0
    ? recentActualLoads.reduce((s, v) => s + v, 0) / recentActualLoads.length
    : 0;

  // Compute raw plan load estimates and their average
  const rawPlanLoads: { date: string; load: number }[] = [];
  for (const d of planDays) {
    const raw = (d.target_distance_km || 0) * (INTENSITY[d.run_type ?? ""] || 0.6);
    if (raw > 0) rawPlanLoads.push({ date: d.day_date, load: raw });
  }
  const avgRawPlanLoad = rawPlanLoads.length > 0
    ? rawPlanLoads.reduce((s, v) => s + v.load, 0) / rawPlanLoads.length
    : 1;

  // Scale factor: match plan load units to actual EPOC units
  const loadScaleFactor = avgActualLoad > 0 ? avgActualLoad / avgRawPlanLoad : 1;

  // Add future plan loads scaled to EPOC units (for dates not yet in pmc_daily)
  const planLoadMap = new Map<string, number>();
  for (const d of planDays) {
    const raw = (d.target_distance_km || 0) * (INTENSITY[d.run_type ?? ""] || 0.6);
    if (raw > 0) planLoadMap.set(d.day_date, raw * loadScaleFactor);
  }

  // Build one DatedLoad entry per day from (trajectory_start - lookback) to race date.
  // Lookback = 5 × max(tau1, tau2) to capture full model memory.
  const lookbackDays = Math.ceil(5 * Math.max(banisterParams.tau1, banisterParams.tau2));
  const trajectoryStartMs = start.getTime();
  const seriesStartMs = trajectoryStartMs - lookbackDays * 86400000;
  const endMs = end.getTime();

  const allLoads: DatedLoad[] = [];
  for (let ms = seriesStartMs; ms <= endMs; ms += 86400000) {
    const dateStr = new Date(ms).toISOString().split("T")[0];
    const load = historicalLoadMap.get(dateStr) ?? planLoadMap.get(dateStr) ?? 0;
    allLoads.push({ date: dateStr, load });
  }

  // Full Banister model: p0 + k1*fitness - k2*fatigue
  // Produces smooth curve (no zigzag) because loads take effect gradually
  const projectedVdots = projectVdotSeries(allLoads, banisterParams);
  // The same loads with the fatigue term left out: the VDOT with fresh legs (#1286).
  const fitnessOnlyVdots = projectFitnessOnlySeries(allLoads, banisterParams);

  const banisterVdotMap = new Map<string, number>();
  const fitnessOnlyMap = new Map<string, number>();
  allLoads.forEach((l, i) => {
    if (l.date >= actuals[0].date) {
      banisterVdotMap.set(l.date, projectedVdots[i]);
      fitnessOnlyMap.set(l.date, fitnessOnlyVdots[i]);
    }
  });

  // Compute normalization ranges for secondary dimensions
  const ctlValues = pmc.map((r) => Number(r.ctl)).filter((v: number) => !isNaN(v));
  const ctlMin = ctlValues.length > 0 ? Math.min(...ctlValues) : 0;
  const ctlMax = ctlValues.length > 0 ? Math.max(...ctlValues) : 1;
  const ctlRange = Math.max(ctlMax - ctlMin, 1);

  const readinessValues = readiness
    .map((r) => Number(r.composite_score))
    .filter((v: number) => !isNaN(v));
  const readinessMin = readinessValues.length > 0 ? Math.min(...readinessValues) : 0;
  const readinessMax = readinessValues.length > 0 ? Math.max(...readinessValues) : 1;
  const readinessRange = Math.max(readinessMax - readinessMin, 1);

  const weightValues = [...weightMap.values()].filter((v) => !isNaN(v));
  const weightMin = weightValues.length > 0 ? Math.min(...weightValues) : 70;
  const weightMax = weightValues.length > 0 ? Math.max(...weightValues) : 80;
  const weightRange = Math.max(weightMax - weightMin, 1);

  type TrajectoryPoint = {
    date: string;
    optimal: number;
    fitnessOnly: number | null;
    actual: number | null;
    projectedVdot: number | null;
    ctl: number | null;
    readiness: number | null;
    weightEffect: number | null;
  };

  const trajectory: TrajectoryPoint[] = [];
  const current = new Date(start);

  // Forward-fill: carry last known normalized values into future dates
  let lastCtlNorm: number | null = null;
  let lastReadinessNorm: number | null = null;
  let lastWeightNorm: number | null = null;

  while (current <= end) {
    const dateStr = current.toISOString().split("T")[0];

    // Include all days (including rest) for a continuous trajectory line
    const optimal = banisterVdotMap.get(dateStr) ?? currentVo2;

    // Normalize secondary dimensions with forward-fill
    const rawCtl = ctlMap.get(dateStr);
    const rawReadiness = readinessMap.get(dateStr);
    const rawWeight = weightMap.get(dateStr);

    const ctlNorm: number | null = rawCtl != null ? (rawCtl - ctlMin) / ctlRange : lastCtlNorm;
    const readinessNorm: number | null = rawReadiness != null ? (rawReadiness - readinessMin) / readinessRange : lastReadinessNorm;
    const weightNorm: number | null = rawWeight != null ? 1 - (rawWeight - weightMin) / weightRange : lastWeightNorm;

    if (ctlNorm != null) lastCtlNorm = ctlNorm;
    if (readinessNorm != null) lastReadinessNorm = readinessNorm;
    if (weightNorm != null) lastWeightNorm = weightNorm;

    trajectory.push({
      date: dateStr,
      optimal,
      fitnessOnly: fitnessOnlyMap.get(dateStr) ?? null,
      actual: actualMap.get(dateStr) ?? null,
      projectedVdot: null, // filled in below
      ctl: ctlNorm,
      readiness: readinessNorm,
      weightEffect: weightNorm,
    });
    current.setUTCDate(current.getUTCDate() + 1);
  }

  // ── Future projection: Banister-based ──
  const actualPoints = trajectory
    .filter((t) => t.actual !== null)
    .map((t) => ({ date: t.date, vdot: t.actual as number }));

  const _lastActualDate = actualPoints.length > 0
    ? actualPoints[actualPoints.length - 1].date : null;

  for (const point of trajectory) {
    point.projectedVdot = banisterVdotMap.get(point.date) ?? null;
  }

  return {
    trajectory,
    norms: { ctlMin, ctlRange, readinessMin, readinessRange, weightMin, weightRange },
  };
}

export default async function TrainingPage() {
  // ⚠️ THIS IS WHAT MAKES THE PAGE DYNAMIC. It was prerendered with a five minute revalidate, and
  // reading a cookie cannot be cached. The trade is deliberate: a cached page cannot know which day
  // it is for the person looking at it, and on a single-user app five minutes of caching is worth
  // less than being right about today while travelling.
  const today = await todayForRequest();
  const [planForPage, _readiness, _pmcLatest, _fitnessLatest, referenceData, banisterParams, trailingLoad, lifecycle] = await Promise.all([
    getPlanForPage(),
    getReadiness(today),
    getPMCLatest(),
    getFitnessLatest(),
    getReferenceData(),
    getBanisterParams(),
    getTrailingLoad(getDb(), today, 28),
    getPlanLifecycle(getDb(), today),
  ]);
  const { planDays, raceInfo, live } = planForPage;
  const engagement = live.engagement;
  const fallback = {
    windowDays: trailingLoad.windowDays,
    meanDailyLoad: Math.round(trailingLoad.meanDailyLoad * 10) / 10,
    activeDays: trailingLoad.activeDays,
    label: `if you keep doing what you're doing (last ${trailingLoad.windowDays} days, ${trailingLoad.activeDays} sessions)`,
  };

  // Trajectory data (depends on raceInfo, banister params, and plan days)
  let trajectoryData: { date: string; optimal: number; fitnessOnly: number | null; actual: number | null; projectedVdot: number | null; ctl: number | null; readiness: number | null; weightEffect: number | null }[] = [];
  let trajectoryNorms: { ctlMin: number; ctlRange: number; readinessMin: number; readinessRange: number; weightMin: number; weightRange: number } | null = null;
  if (raceInfo) {
    const result = await getTrajectoryData(raceInfo.race_date, banisterParams, planDays);
    trajectoryData = result.trajectory;
    trajectoryNorms = result.norms;
  }

  // Compute stats for header + race countdown
  const totalWeeks = planDays.length > 0
    ? Math.max(...planDays.map((d) => d.week_number ?? 0))
    : 0;

  const todayEntry = planDays.find((d) => d.day_date === today);
  const currentWeek = todayEntry?.week_number ?? 1;

  // Race-calibrated VDOT from Banister model — no Garmin fallback
  const banisterVdot = banisterParams ? Number(banisterParams.current_vdot) : 0;
  const currentVdot = banisterVdot;

  // Compute goal VDOT from the plan's target HM time (or fallback to 49)
  const goalVdot = raceInfo?.goal_time_seconds
    ? vdotFromHmSeconds(Number(raceInfo.goal_time_seconds))
    : 49;

  // "No live plan" is a first-class state, not an empty one (#698, #701). The
  // athlete may be training without a script — Garmin still records every
  // session — so load, fitness, readiness and the model-vs-Garmin comparison
  // all render regardless. Only the plan-specific surfaces (schedule, race
  // countdown, week counter) go away, replaced by what was actually observed.
  const planLive = engagement.planLive;

  // Days until race for the thin header bar. Keep the raw (signed) value: a
  // negative number means the race is in the past — clamping it to 0 made a
  // finished race read "0d to race" as if it were today.
  const rawDaysUntilRace = raceInfo
    ? daysUntil(raceInfo.race_date)
    : null;
  const daysUntilRace = rawDaysUntilRace != null ? Math.max(0, rawDaysUntilRace) : 0;
  const racePast = rawDaysUntilRace != null && rawDaysUntilRace < 0;

  // Header subtitle. Never present a dormant or unfollowed plan as live: the
  // engagement basis says exactly what the situation is, in plain words.
  const cur = lifecycle.current;
  const planSubtitle = !planLive
    ? cur?.state === "finished"
      ? `${cur.name} · finished ${cur.raceDate} · ${cur.sessionsDone} of ${cur.sessionsPlanned} sessions done`
      : cur?.state === "dropped"
        ? `${cur.name} · dropped · ${fallback.activeDays} sessions in the last ${fallback.windowDays} days`
        : engagement.state === "absent"
          ? `No training plan · ${fallback.activeDays} sessions in the last ${fallback.windowDays} days`
          : `${engagement.basis} · ${fallback.activeDays} sessions in the last ${fallback.windowDays} days`
    : racePast
      ? `${raceInfo?.plan_name || "Training Plan"} · race completed ${Math.abs(rawDaysUntilRace as number)}d ago`
      : `${raceInfo?.plan_name || "Training Plan"} · ${daysUntilRace}d to race${todayEntry ? ` · Week ${currentWeek}/${totalWeeks}` : ""}`;

  return (
    <div className="container mx-auto px-3 sm:px-6 py-4 sm:py-8 max-w-7xl">
      {/* Page header — thin bar with race context */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Training</h1>
          <p className="text-sm text-muted-foreground" data-testid="training-subtitle">{planSubtitle}</p>
        </div>
        {planLive && <TrainingControls />}
      </div>

      <div className="space-y-6">
        {/* The plan's lifecycle in plain words, with Drop, Past plans and New plan (soma#926). */}
        <PlanLifecycleCard lifecycle={lifecycle} fallbackLabel={fallback.label} />
        {/* Training Dashboard — client component managing graph, trajectory, and plan */}
        <TrainingDashboard
          planDays={planDays}
          today={today}
          raceInfo={raceInfo}
          trajectoryData={trajectoryData}
          trajectoryNorms={trajectoryNorms}
          currentVdot={currentVdot}
          goalVdot={goalVdot}
          referenceData={referenceData}
          engagement={engagement}
          fallback={fallback}
        />
      </div>
    </div>
  );
}
