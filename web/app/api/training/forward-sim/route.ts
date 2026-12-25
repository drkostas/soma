import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getLivePlan, getTrailingLoad } from "@/lib/live-plan";
import { todayForRequest } from "@/lib/request-tz";
import { DEFAULT_CALIBRATION_WEIGHT_KG, adjustVdotForWeight, planLoadScale } from "banister";

export const dynamic = "force-dynamic";

/**
 * GET /api/training/forward-sim
 *
 * Returns all seeds needed for client-side forward simulation:
 * - PMC state (today's CTL, ATL, TSB)
 * - Banister params (personal or default τ1/τ2/k1/k2/p0)
 * - Current readiness composite z-score
 * - Calibration weights
 * - Remaining plan days with workout details
 * - Current weight-adjusted VDOT
 * - Garmin comparison data for charts
 */
export async function GET() {
  const sql = getDb();
  // The calendar date on the device that makes this request, never the database's New York clock.
  const today = await todayForRequest();

  const [
    pmcRows,
    banisterRows,
    readinessRows,
    calibRows,
    fitnessRows,
    livePlan,
    garminLoadRows,
    garminReadinessRows,
    garminVo2Rows,
    garminRaceRows,
    trailingLoad,
  ] = await Promise.all([
    // Current PMC
    sql`SELECT ctl, atl, tsb FROM pmc_daily ORDER BY date DESC LIMIT 1`
      .catch(() => []),
    // Banister params (latest fitted)
    sql`SELECT p0, k1, k2, tau1, tau2, n_anchors, current_vdot, fitted_at::text
        FROM banister_params ORDER BY fitted_at DESC LIMIT 1`
      .catch(() => []),
    // Today's readiness
    sql`SELECT composite_score, traffic_light, flags
        FROM daily_readiness
        WHERE date <= ${today}
        ORDER BY date DESC LIMIT 1`
      .catch(() => []),
    // Calibration state
    sql`SELECT phase, data_days, weights, force_equal
        FROM calibration_state ORDER BY updated_at DESC LIMIT 1`
      .catch(() => []),
    // Latest fitness/VDOT
    sql`SELECT vo2max, vdot_adjusted, weight_kg
        FROM fitness_trajectory WHERE vo2max IS NOT NULL
        ORDER BY date DESC LIMIT 1`
      .catch(() => []),
    // The LIVE plan and all its days (past + future), or no plan at all. This
    // no longer trusts status='active': a plan whose race was months ago and
    // that has no sessions near today is dormant, and the sim must not project
    // from it (#701). `livePlan.engagement` says which case we are in.
    getLivePlan(sql, today),
    // Garmin 7-day/28-day load for comparison (last 90 days)
    sql`SELECT date::text as date, daily_load, ctl, atl
        FROM pmc_daily
        WHERE date >= ${today}::date - interval '90 days'
        ORDER BY date`
      .catch(() => []),
    // Garmin training readiness for comparison
    sql`SELECT h.date::text as date,
               h.training_readiness_score AS garmin_score,
               r.composite_score AS our_score
        FROM daily_health_summary h
        LEFT JOIN daily_readiness r ON h.date = r.date
        WHERE h.date >= ${today}::date - interval '90 days'
          AND h.training_readiness_score IS NOT NULL
        ORDER BY h.date`
      .catch(() => []),
    // Garmin VO2max + weight for comparison (weight needed for inline VDOT adjustment)
    sql`SELECT date::text as date, vo2max, vdot_adjusted, weight_kg
        FROM fitness_trajectory
        WHERE date >= ${today}::date - interval '90 days'
          AND vo2max IS NOT NULL
        ORDER BY date`
      .catch(() => []),
    // Race predictions for comparison (Daniels from VDOT + Garmin race prediction)
    sql`SELECT date::text as date, race_prediction_seconds, vdot_adjusted, vo2max, weight_kg
        FROM fitness_trajectory
        WHERE date >= ${today}::date - interval '90 days'
          AND vo2max IS NOT NULL
        ORDER BY date`
      .catch(() => []),
    // What the athlete has actually been doing over the trailing 28 days. When
    // no plan is live this is the projection baseline: "if you keep doing what
    // you're doing", which the UI must label as an observation, not a plan.
    getTrailingLoad(sql, today, 28),
  ]);

  // Empty unless the plan is live; every downstream use of planDays inherits
  // the live rule from this one line.
  const planDays = livePlan.days;

  const pmc = pmcRows[0] ?? { ctl: 0, atl: 0, tsb: 0 };
  const fitness = fitnessRows[0] ?? { vo2max: 47, vdot_adjusted: 47, weight_kg: DEFAULT_CALIBRATION_WEIGHT_KG };
  const banister = banisterRows[0] ?? { p0: 0, k1: 0.05, k2: 0.08, tau1: 42, tau2: 7, n_anchors: 0, current_vdot: 0 };
  const readiness = readinessRows[0] ?? { composite_score: null, traffic_light: "unknown", flags: [] };
  const calib = calibRows[0] ?? { phase: 1, data_days: 0, weights: { hrv: 0.25, sleep: 0.25, rhr: 0.25, bb: 0.25 }, force_equal: false };

  // Race-calibrated VDOT from Banister model — no Garmin fallback
  const banisterCurrentVdot = Number(banister.current_vdot) || 0;
  const effectiveVdot = banisterCurrentVdot;

  // The factor that brings the plan's distance times intensity (about 0 to 15) to the real EPOC
  // loads (a few hundred), from banister (#1321), so the client scales the plan exactly as the
  // training page does. Only meaningful when there are plan loads to scale. With no live plan,
  // report 1 so the client scales nothing by nothing (planLoadScale also gives 1 with no plan loads).
  const epocScaleFactor = livePlan.engagement.planLive
    ? planLoadScale(
        garminLoadRows.map((r) => Number(r.daily_load ?? 0)),
        planDays.map((d) => ({ runType: d.run_type == null ? null : String(d.run_type), distanceKm: Number(d.target_distance_km) })),
      )
    : 1;

  return NextResponse.json({
    today,
    epocScaleFactor,
    // Whether there is a plan worth simulating from, and why. Clients gate
    // the plan-driven projection on `engagement.planLive` and otherwise draw
    // the `fallback` baseline, labelled as what the athlete has been doing.
    engagement: livePlan.engagement,
    fallback: {
      windowDays: trailingLoad.windowDays,
      meanDailyLoad: Math.round(trailingLoad.meanDailyLoad * 10) / 10,
      activeDays: trailingLoad.activeDays,
      label: `if you keep doing what you're doing (last ${trailingLoad.windowDays} days, ${trailingLoad.activeDays} sessions)`,
    },
    pmc: {
      ctl: Number(pmc.ctl),
      atl: Number(pmc.atl),
      tsb: Number(pmc.tsb),
    },
    banister: {
      p0: Number(banister.p0),
      k1: Number(banister.k1),
      k2: Number(banister.k2),
      tau1: Number(banister.tau1),
      tau2: Number(banister.tau2),
      nAnchors: Number(banister.n_anchors ?? 0),
    },
    readiness: {
      compositeZ: Number(readiness.composite_score),
      trafficLight: readiness.traffic_light,
      flags: readiness.flags ?? [],
    },
    calibration: {
      phase: Number(calib.phase),
      dataDays: Number(calib.data_days),
      weights: calib.weights,
      forceEqual: calib.force_equal,
    },
    fitness: {
      vo2max: Number(fitness.vo2max),
      vdotAdjusted: effectiveVdot,
      weightKg: Number(fitness.weight_kg),
      calibrationWeightKg: DEFAULT_CALIBRATION_WEIGHT_KG,
    },
    planDays: planDays.map((d) => ({
      id: d.id,
      dayDate: d.day_date,
      weekNumber: d.week_number,
      runType: d.run_type,
      runTitle: d.run_title,
      targetDistanceKm: Number(d.target_distance_km ?? 0),
      workoutSteps: d.workout_steps,
      loadLevel: d.load_level,
      gymWorkout: d.gym_workout,
      gymNotes: d.gym_notes,
      completed: d.completed,
      garminWorkoutId: d.garmin_workout_id,
      garminPushStatus: d.garmin_push_status,
      actualDistanceKm: d.actual_distance_km ? Number(d.actual_distance_km) : null,
    })),
    comparison: {
      load: garminLoadRows.map((r) => ({
        date: r.date,
        dailyLoad: Number(r.daily_load ?? 0),
        ctl: Number(r.ctl ?? 0),
        atl: Number(r.atl ?? 0),
      })),
      readiness: garminReadinessRows.map((r) => ({
        date: r.date,
        garminScore: Number(r.garmin_score ?? 0),
        ourScore: Number(r.our_score ?? 0),
      })),
      fitness: (() => {
        const calibWeight = DEFAULT_CALIBRATION_WEIGHT_KG; // reference weight for VDOT calibration
        let lastWeight: number | null = null;
        return garminVo2Rows.map((r) => {
          const vo2 = Number(r.vo2max ?? 0);
          if (r.weight_kg != null) lastWeight = Number(r.weight_kg);
          // Use DB vdot_adjusted if available, otherwise compute from weight
          const vdotAdj = r.vdot_adjusted != null
            ? Number(r.vdot_adjusted)
            : lastWeight ? adjustVdotForWeight(vo2, calibWeight, lastWeight) : vo2;
          return {
            date: r.date,
            garminVo2max: vo2,
            ourVdot: Math.round(vdotAdj * 10) / 10,
          };
        });
      })(),
      racePrediction: (() => {
        const calibWeight = Number(fitness.weight_kg) || DEFAULT_CALIBRATION_WEIGHT_KG;
        let lastWeight: number | null = null;
        return garminRaceRows.map((r) => {
          const vo2 = Number(r.vo2max ?? 0);
          if (r.weight_kg != null) lastWeight = Number(r.weight_kg);
          const vdotAdj = r.vdot_adjusted != null
            ? Number(r.vdot_adjusted)
            : lastWeight ? adjustVdotForWeight(vo2, calibWeight, lastWeight) : vo2;
          return {
            date: r.date,
            garminSeconds: r.race_prediction_seconds ? Number(r.race_prediction_seconds) : null,
            ourVdot: Math.round(vdotAdj * 10) / 10,
          };
        });
      })(),
    },
  });
}
