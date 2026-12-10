import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getLivePlan } from "@/lib/live-plan";
import { projectVdotSeries, projectFitnessOnlySeries, buildDatedLoads, addDays, DEFAULT_BANISTER } from "banister";
import { vdotFromHmSeconds } from "banister";

/**
 * Optimal-vs-actual VDOT trajectory for the mobile app. Ports the training
 * page's server-side `getTrajectoryData`: the Banister-projected optimal VDOT
 * curve from the athlete's real loads out to the race date, the same curve with
 * the fatigue term left out (the VDOT with fresh legs), the actual Garmin
 * VDOT, plus the race date and goal VDOT (for the goal band / race marker).
 * Returns an empty trajectory (200) when the derived tables or an active plan
 * are absent (e.g. the demo DB), so the app falls back to its model-vs-Garmin view.
 */
async function safeQuery<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try { return await fn(); } catch { return fallback; }
}

export async function GET() {
  const sql = getDb();

  // Only a LIVE plan has a race worth projecting toward. The Knoxville plan's
  // race was five months ago; projecting "to the race" from it drew a curve
  // toward a date in the past (#701). Dormant/absent → the same empty shape
  // the app already handles, plus the engagement so it can say why.
  const livePlan = await getLivePlan(sql);
  const race = livePlan.plan;
  if (!race?.race_date) {
    return NextResponse.json({ trajectory: [], raceDate: null, goalVdot: null, engagement: livePlan.engagement });
  }
  const raceDate = String(race.race_date);
  const goalVdot = race.goal_time_seconds ? vdotFromHmSeconds(Number(race.goal_time_seconds)) : null;

  const banister = (await safeQuery(
    () => sql`SELECT p0, k1, k2, tau1, tau2, current_vdot FROM banister_params ORDER BY fitted_at DESC LIMIT 1`,
    [] as Record<string, unknown>[],
  ))[0] ?? null;

  const planDays: Record<string, unknown>[] = livePlan.days.map((d) => ({
    day_date: d.day_date,
    run_type: d.run_type,
    target_distance_km: d.target_distance_km,
  }));

  const [actuals, pmcRows] = await Promise.all([
    safeQuery(() => sql`SELECT date::text AS date, vo2max FROM fitness_trajectory WHERE vo2max IS NOT NULL ORDER BY date`, [] as Record<string, unknown>[]),
    safeQuery(() => sql`SELECT date::text AS date, daily_load FROM pmc_daily ORDER BY date`, [] as Record<string, unknown>[]),
  ]);
  if (actuals.length === 0) return NextResponse.json({ trajectory: [], raceDate, goalVdot });

  const currentVo2 = banister?.current_vdot ? Number(banister.current_vdot) : 0;
  const rawP0 = banister ? Number(banister.p0) : 0;
  const params = banister
    ? {
        p0: rawP0 > 0 ? rawP0 : currentVo2,
        k1: Number(banister.k1) || DEFAULT_BANISTER.k1,
        k2: Number(banister.k2) || DEFAULT_BANISTER.k2,
        tau1: Number(banister.tau1) || DEFAULT_BANISTER.tau1,
        tau2: Number(banister.tau2) || DEFAULT_BANISTER.tau2,
      }
    : { ...DEFAULT_BANISTER, p0: currentVo2 };

  // The same series the training page projects, built by banister (#1321). Dates are stepped as
  // YYYY-MM-DD strings, so the series is the same on a server in any time zone (#1286).
  const firstActual = String(actuals[0].date);
  const allLoads = buildDatedLoads({
    actual: pmcRows.map((r) => ({ date: String(r.date), load: Number(r.daily_load) || 0 })),
    plan: planDays.map((d) => ({ date: String(d.day_date), runType: d.run_type == null ? null : String(d.run_type), distanceKm: Number(d.target_distance_km) })),
    from: firstActual,
    to: raceDate,
    params,
  });
  const projected = projectVdotSeries(allLoads, params);
  const fitnessOnly = projectFitnessOnlySeries(allLoads, params);
  const optimalMap = new Map<string, number>();
  const fitnessOnlyMap = new Map<string, number>();
  allLoads.forEach((l, i) => {
    if (l.date >= firstActual) {
      optimalMap.set(l.date, projected[i]);
      fitnessOnlyMap.set(l.date, fitnessOnly[i]);
    }
  });
  const actualMap = new Map(actuals.map((a) => [String(a.date), Number(a.vo2max)]));

  const trajectory: { date: string; optimal: number; fitnessOnly: number | null; actual: number | null }[] = [];
  for (let dateStr = firstActual; dateStr <= raceDate; dateStr = addDays(dateStr, 1)) {
    trajectory.push({
      date: dateStr,
      optimal: Math.round((optimalMap.get(dateStr) ?? currentVo2) * 10) / 10,
      // The VDOT with fresh legs: the same loads without the fatigue term (#1286).
      fitnessOnly: fitnessOnlyMap.has(dateStr) ? Math.round((fitnessOnlyMap.get(dateStr) as number) * 10) / 10 : null,
      actual: actualMap.has(dateStr) ? Math.round((actualMap.get(dateStr) as number) * 10) / 10 : null,
    });
  }

  return NextResponse.json({ trajectory, raceDate, goalVdot: goalVdot != null ? Math.round(goalVdot * 10) / 10 : null });
}
