/** The athlete's days in the shape Garmin Connect returns them, so that soma's own parsers read them. */
import { allPaces } from "banister";
import {
  BIRTH_YEAR, HEIGHT_CM, bodyFat, chance, dayNumber, dayOf, fitness, gymHeartRates, gymOn, nightBefore,
  runOn, shiftDay, watchHalfPrediction, watchVo2max, weighIn, weightTrend, type OtherActivity, type Run,
} from "./athlete";

export interface RawDay { date: string; endpoint_name: string; raw_json: unknown }
export interface RawActivity { activity_id: number; endpoint_name: string; raw_json: unknown }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const share = (x: number) => Math.max(1, Math.min(99, Math.round(x)));
const back = (iso: string, days: number) => Array.from({ length: days }, (_, i) => shiftDay(iso, -i));
const loadOn = (iso: string) => runOn(iso)?.load ?? 0;

/** Every daily payload the pages and the parsers read. */
export function rawDay(iso: string): RawDay[] {
  const night = nightBefore(iso), day = dayOf(iso), scale = weighIn(iso), gym = gymOn(iso);
  const acute = mean(back(iso, 7).map(loadOn)) * 7, chronic = mean(back(iso, 28).map(loadOn)) * 7;
  const ratio = chronic > 0 ? acute / chronic : 0;
  const readiness = Math.max(12, Math.min(98, Math.round(night.battery * 0.55 + night.score * 0.4 + (night.hrv - 60) * 0.6)));
  const vo2 = watchVo2max(iso), up = fitness(iso) >= fitness(shiftDay(iso, -14));
  const week = back(iso, ((dayNumber(iso) + 3) % 7) + 1).map(dayOf);
  const moderate = week.reduce((s, d) => s + d.moderate, 0), vigorous = week.reduce((s, d) => s + d.vigorous, 0);
  const level = readiness >= 75 ? "HIGH" : readiness >= 50 ? "MODERATE" : "LOW";
  const out: Array<[string, unknown]> = [
    ["user_summary", {
      totalSteps: day.steps, dailyStepGoal: 10000, totalDistanceMeters: day.distanceM, floorsClimbed: day.floors, activeTimeInSeconds: Math.round(day.steps * 0.62),
      sedentaryTimeInSeconds: 38000, moderateIntensityMinutes: day.moderate, vigorousIntensityMinutes: day.vigorous,
      totalKilocalories: day.total, activeKilocalories: day.active, bmrKilocalories: day.bmr, restingHeartRate: night.rhr, minHeartRate: night.rhr - 3,
      maxHeartRate: runOn(iso)?.maxHr ?? (gym ? 148 : 118), averageStressLevel: day.stress, maxStressLevel: day.stressMax,
      bodyBatteryChargedValue: day.charged, bodyBatteryDrainedValue: day.drained, sleepingTimeInSeconds: night.total, bodyBatteryAtWakeTime: night.battery,
      lastSevenDaysAvgRestingHeartRate: Math.round(mean(back(iso, 7).map((d) => nightBefore(d).rhr))),
    }],
    ["sleep_data", { dailySleepDTO: {
      calendarDate: iso, sleepStartTimestampLocal: night.bedMs, sleepEndTimestampLocal: night.wakeMs, sleepTimeSeconds: night.total,
      deepSleepSeconds: night.deep, lightSleepSeconds: night.light, remSleepSeconds: night.rem, awakeSleepSeconds: night.awake,
      averageSpO2Value: night.spo2, lowestSpO2Value: night.spo2Low, averageRespirationValue: night.breath, avgHeartRate: night.rhr + 4, avgSleepStress: night.stress,
      sleepScores: { overall: { value: night.score, qualifierKey: night.score >= 90 ? "EXCELLENT" : night.score >= 80 ? "GOOD" : night.score >= 60 ? "FAIR" : "POOR" } },
    } }],
    ["hrv_data", { hrvSummary: {
      calendarDate: iso, weeklyAvg: night.hrvWeek, lastNightAvg: night.hrv, status: night.hrvWeek >= 54 ? "BALANCED" : "UNBALANCED",
      baseline: { lowUpper: 50, balancedLow: 54, balancedUpper: 72 },
    } }],
    ["training_readiness", [{
      calendarDate: iso, validSleep: true, score: readiness, level,
      hrvFactorPercent: share(60 + 3 * (night.hrv - 60)), hrvFactorFeedback: night.hrv >= 56 ? "GOOD" : "MODERATE",
      stressHistoryFactorPercent: share(112 - 1.4 * day.stress), acwrFactorPercent: share(100 - 60 * Math.abs(ratio - 1)),
      recoveryTimeFactorPercent: share(night.battery), sleepHistoryFactorPercent: share(night.score),
    }]],
    ["respiration_data", { avgWakingRespirationValue: Number((night.breath + 1.4).toFixed(1)), avgSleepRespirationValue: night.breath, lowestRespirationValue: Math.round(night.breath - 3), highestRespirationValue: Math.round(night.breath + 7) }],
    ["spo2_data", { averageSpO2: night.spo2, lowestSpO2: night.spo2Low, avgSleepSpO2: night.spo2 }],
    ["max_metrics", [{ generic: { calendarDate: iso, vo2MaxPreciseValue: vo2, vo2MaxValue: Math.round(vo2) } }]],
    ["race_predictions", { calendarDate: iso, timeHalfMarathon: watchHalfPrediction(iso) }],
    ["training_status", {
      mostRecentVO2Max: { generic: { calendarDate: iso, vo2MaxPreciseValue: vo2 } },
      mostRecentTrainingLoadBalance: { metricsTrainingLoadBalanceDTOMap: { 1000000001: { trainingBalanceFeedbackPhrase: "BALANCED" } } },
      mostRecentTrainingStatus: { latestTrainingStatusData: { 1000000001: {
        calendarDate: iso, sport: "RUNNING", trainingStatus: up ? 7 : 4, trainingStatusFeedbackPhrase: up ? "PRODUCTIVE_1" : "MAINTAINING_1",
        acuteTrainingLoadDTO: { dailyTrainingLoadAcute: Math.round(acute), dailyTrainingLoadChronic: Math.round(chronic), dailyAcuteChronicWorkloadRatio: Number(ratio.toFixed(1)), acwrStatus: ratio > 1.5 ? "HIGH" : ratio < 0.8 ? "LOW" : "OPTIMAL" },
      } } },
    }],
    ["endurance_score", { overallScore: Math.round(4900 + 260 * (fitness(iso) - 45) + chronic), classification: 3 }],
    ["hill_score", { overallScore: Math.round(46 + 4 * (fitness(iso) - 45)), strengthScore: Math.round(24 + 2 * (fitness(iso) - 45)), enduranceScore: Math.round(52 + 4 * (fitness(iso) - 45)) }],
    ["intensity_minutes_data", { weekGoal: 150, weeklyModerate: moderate, weeklyVigorous: vigorous, weeklyTotal: moderate + 2 * vigorous }],
    ["fitnessage_data", {
      chronologicalAge: Number(iso.slice(0, 4)) - BIRTH_YEAR, fitnessAge: Number((26.5 - 0.6 * (fitness(iso) - 45) + bodyFat(iso) / 20).toFixed(1)), achievableFitnessAge: 22.5,
      components: { rhr: { value: night.rhr }, bmi: { value: Number((weightTrend(iso) / (HEIGHT_CM / 100) ** 2).toFixed(1)) }, vigorousDaysAvg: { value: 3 }, vigorousMinutesAvg: { value: vigorous } },
    }],
  ];
  if (scale !== null) {
    const grams = Math.round(scale * 1000);
    const bmi = Number((scale / (HEIGHT_CM / 100) ** 2).toFixed(1));
    out.push(["daily_weigh_ins", { dateWeightList: [{ calendarDate: iso, weight: grams, bmi, bodyFat: bodyFat(iso), sourceType: "INDEX_SCALE" }] }]);
    out.push(["body_composition", { startDate: iso, endDate: iso, totalAverage: { weight: grams, bmi, bodyFat: bodyFat(iso) } }]);
  }
  if (gym) out.push(["heart_rates", { calendarDate: iso, heartRateValues: gymHeartRates(gym) }]);
  return out.map(([endpoint_name, raw_json]) => ({ date: iso, endpoint_name, raw_json }));
}

/** The account's own settings, stored once, on the newest day. */
export const accountRows = (iso: string): RawDay[] => {
  const userData = { gender: "MALE", weight: Math.round(weightTrend(iso) * 1000), height: HEIGHT_CM, birthDate: `${BIRTH_YEAR}-06-01`, vo2MaxRunning: watchVo2max(iso) };
  return [{ date: iso, endpoint_name: "user_settings", raw_json: { userData } }, { date: iso, endpoint_name: "user_profile", raw_json: { userData } }];
};

const utc = (start: string, plusS = 0) => new Date(Date.parse(`${start.replace(" ", "T")}Z`) + plusS * 1000);
/** Two hours behind the local time, so both the local and the GMT stamp are in the payload as Garmin has them. */
const gmt = (start: string) => utc(start, -7200).toISOString().slice(0, 19).replace("T", " ");

function laps(run: Run): Record<string, unknown>[] {
  const whole = Math.floor(run.distanceM / 1000), rest = run.distanceM - whole * 1000;
  const lengths = [...Array<number>(whole).fill(1000), ...(rest > 60 ? [rest] : [])];
  const quality = run.kind === "tempo" || run.kind === "intervals";
  // A quality day warms up and cools down slowly; every other run drifts a little.
  const weight = lengths.map((_, i) => {
    const edge = i < 2 || i >= whole - 2;
    return (quality ? (edge ? 1.13 : run.kind === "intervals" && i % 2 ? 1.06 : 0.9) : 1 + 0.01 * ((i / whole) - 0.5)) * (1 + 0.012 * (chance(`lap:${run.date}:${i}`) - 0.5) * 2);
  });
  const scale = run.durationS / lengths.reduce((s, m, i) => s + (m / 1000) * weight[i], 0);
  let at = 0;
  return lengths.map((m, i) => {
    const duration = Number(((m / 1000) * weight[i] * scale).toFixed(1));
    const lap = {
      lapIndex: i + 1, startTimeGMT: utc(run.start, at - 7200).toISOString().slice(0, 19), distance: Number(m.toFixed(1)), duration, movingDuration: duration,
      averageSpeed: Number((m / duration).toFixed(3)), averageHR: Math.round(run.avgHr - 5 + (10 * i) / Math.max(1, lengths.length - 1) + (quality && weight[i] < 1 ? 5 : 0)),
      maxHR: Math.min(run.maxHr, run.avgHr + 9), averageRunCadence: Math.round(170 + 8 * (1.05 - weight[i]) * 4), elevationGain: Math.round(run.elevationM / lengths.length), intensityType: "ACTIVE", startLatitude: 40.7851, startLongitude: -73.9683,
    };
    at += duration;
    return lap;
  });
}

function zones(run: Run): unknown[] {
  const share = { easy: [0.12, 0.7, 0.16, 0.02, 0], long: [0.06, 0.56, 0.34, 0.04, 0], tempo: [0.06, 0.24, 0.24, 0.42, 0.04], intervals: [0.07, 0.26, 0.2, 0.29, 0.18], race: [0, 0.02, 0.1, 0.63, 0.25] }[run.kind] ?? [0.1, 0.7, 0.2, 0, 0];
  return share.map((s, i) => ({ zoneNumber: i + 1, secsInZone: Math.round(run.durationS * s), zoneLowBoundary: [95, 114, 133, 152, 171][i], zoneHighBoundary: [113, 132, 151, 170, 220][i] }));
}

/** A loop through a public park, one point every ten seconds. */
function details(run: Run): unknown {
  const keys = ["directTimestamp", "directLatitude", "directLongitude", "directHeartRate", "directSpeed", "directElevation", "directDoubleCadence", "sumDistance"];
  const n = Math.floor(run.durationS / 10), t0 = utc(run.start, -7200).getTime(), speed = run.distanceM / run.durationS;
  const lapsRun = run.distanceM / 9700, turn = chance(`turn:${run.date}`) * 2 * Math.PI;
  return {
    metricDescriptors: keys.map((key, metricsIndex) => ({ key, metricsIndex })),
    activityDetailMetrics: Array.from({ length: n }, (_, i) => {
      const t = turn + (2 * Math.PI * lapsRun * i) / n, wave = Math.sin(3 * t);
      return { metrics: [
        t0 + i * 10_000, Number((40.7825 + 0.0135 * Math.sin(t) + 0.0011 * Math.sin(5 * t)).toFixed(6)), Number((-73.9656 + 0.0085 * Math.cos(t) + 0.0123 * Math.sin(t) * 0.75).toFixed(6)),
        Math.round(run.avgHr - 6 + (12 * i) / n + 3 * wave), Number((speed * (1 + 0.05 * wave)).toFixed(3)), Number((32 + 11 * Math.sin(2 * t) + 4 * Math.sin(5 * t)).toFixed(1)),
        Math.round(172 + 5 * wave), Number((speed * i * 10).toFixed(1)),
      ] };
    }),
  };
}

/** A run's payloads. The point-by-point record is large, so only the recent runs carry it. */
export function runRows(run: Run, withDetails: boolean): RawActivity[] {
  const paces = allPaces(fitness(run.date));
  const speed = run.distanceM / run.durationS;
  const cadence = Math.round(168 + (paces.E[0] - run.durationS / (run.distanceM / 1000)) / 12);
  // Two pairs in use, each replaced before the 700 km that it is good for.
  const fast = run.kind === "tempo" || run.kind === "intervals" || run.kind === "race";
  const pair = Math.floor(dayNumber(run.date) / (fast ? 196 : 126));
  const shoe = { gearPk: pair * 2 + (fast ? 1 : 0), displayName: `${fast ? "Tempo shoe" : "Daily trainer"}, pair ${pair - (fast ? 101 : 157)}` };
  const rows: Array<[string, unknown]> = [
    ["summary", {
      activityId: run.id, activityName: run.name, activityType: { typeKey: "running" }, startTimeLocal: run.start, startTimeGMT: gmt(run.start), beginTimestamp: utc(run.start, -7200).getTime(),
      distance: run.distanceM, duration: run.durationS, movingDuration: run.durationS, averageHR: run.avgHr, maxHR: run.maxHr, minHR: 88, calories: run.kcal, elevationGain: run.elevationM,
      averageSpeed: Number(speed.toFixed(3)), maxSpeed: Number((speed * 1.25).toFixed(3)), averageRunningCadenceInStepsPerMinute: cadence, avgStrideLength: Number(((speed * 6000) / cadence).toFixed(1)), steps: Math.round((run.durationS / 60) * cadence),
      vO2MaxValue: Math.round(watchVo2max(run.date)), aerobicTrainingEffect: Number(Math.min(5, 1.9 + run.load / 110).toFixed(1)), anaerobicTrainingEffect: run.kind === "intervals" ? 2.4 : 0.3, activityTrainingLoad: run.load, manufacturer: "GARMIN",
    }],
    ["splits", { activityId: run.id, lapDTOs: laps(run) }],
    ["hr_zones", zones(run)],
    ["weather", { temp: run.tempF, apparentTemp: run.tempF - 1, relativeHumidity: 60, windSpeed: 6, windDirection: 220, weatherTypeDTO: { desc: run.sky } }],
    ["gear", [{ ...shoe, customMakeModel: null, gearTypeName: "Shoes", gearStatusName: "active", maximumMeters: 700000 }]],
  ];
  if (withDetails) rows.push(["details", details(run)]);
  return rows.map(([endpoint_name, raw_json]) => ({ activity_id: run.id, endpoint_name, raw_json }));
}

export const otherRow = (a: OtherActivity): RawActivity => ({
  activity_id: a.id, endpoint_name: "summary",
  raw_json: {
    activityId: a.id, activityName: a.name, activityType: { typeKey: a.type }, startTimeLocal: a.start, startTimeGMT: gmt(a.start), beginTimestamp: utc(a.start, -7200).getTime(),
    distance: a.distanceM, duration: a.durationS, movingDuration: a.durationS, averageHR: a.avgHr, maxHR: a.avgHr + 24, minHR: 80, calories: a.kcal, elevationGain: a.elevationM,
    averageSpeed: Number((a.distanceM / a.durationS).toFixed(3)), maxSpeed: a.maxSpeed, activityTrainingLoad: Math.round((a.durationS / 60) * 1.1), manufacturer: "GARMIN",
    ...(a.type === "lap_swimming" ? { averageSwolf: 44, averageStrokeCount: 19, strokes: Math.round(a.distanceM / 1.3) } : {}),
  },
});
