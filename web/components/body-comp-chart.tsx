"use client";

import { useEffect, useState } from "react";
import { KCAL_PER_KG_FAT, daysBetween, isEstimate } from "macro-engine-core";
import { Card, CardContent } from "@/components/ui/card";
import type { ChartTooltipProps } from "@/lib/chart-types";
import { dayTime, goalLineFrom, timeDay, timeTicks } from "@/lib/goal-line";
import { PREDICTION_DAYS, predictedWeight } from "@/lib/weight-prediction";
import {
  Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceLine, ComposedChart, Bar, Cell } from "recharts";

interface BodyCompData {
  /** What the profile lacks for a trajectory, in words, when that is why it is empty. */
  missing?: string[];
  profile: {
    currentWeight: number;
    latestActualWeight: number;
    latestActualBf?: number;
    currentBf: number;
    targetWeight: number;
    targetBf: number;
    targetDate: string;
    deficit: number;
    ffm: number;
    fatToLose: number;
    energyDensity?: { kcalPerKg: number; source: "measured" | "standard"; text: string };
    /** The weekly loss the goal needs, or null once its date has passed. */
    weeklyRate: number | null;
    daysRemaining: number;
    requiredDeficit: number;
    onTrack: boolean;
    targetDatePassed: boolean;
    realisticDate: string | null;
    trendTargetDate: string | null;
    trendSlope: number;
    trendAnchor: number;
    trendLinB: number;
    trendC2Raw: number;
    trendLastDate: string;
    avgActualDeficit: number;
    closedDeficitDays: number;
    totalActualDeficit: number;
    /** The window every summed number refers to (#728). Absent on older payloads. */
    window?: { start: string | null; end: string | null; countedDays: number; active: boolean; label: string; estimate?: string | null };
  };
  weights: { date: string; weight: number; smoothed: number; bf: number; smoothedBf: number }[];
  goalLine: { date: string; weight: number; bf: number }[];
  trendPrediction: { date: string; weight: number; bf: number }[];
  calPredicted: { date: string; weight: number; closed: boolean }[];
  dailyDeficits: {
    date: string; bmr: number; dailyActivity: number; runCal: number; runDistKm: number;
    gymCal: number; gymTitle: string; totalBurn: number; consumed: number;
    deficit: number; cumulative: number | null; goalPace: number | null; closed: boolean; isToday: boolean;
    coverage?: number | null; counted?: boolean; inWindow?: boolean;
    /** observed | partial | extrapolated | unknown (soma#891) and the weigh-in interval an estimate came from. */
    source?: string; intervalStart?: string | null; intervalEnd?: string | null;
  }[];
  goalDeficit: number;
}

export function BodyCompChart() {
  const [data, setData] = useState<BodyCompData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/nutrition/body-comp")
      .then(r => r.json())
      .then(d => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-center text-muted-foreground py-8 animate-pulse">Loading trajectory...</div>;
  // An empty trajectory (no profile yet, or the nutrition tables missing on a fresh fork) renders
  // the empty state instead of destructuring a null profile.
  if (data?.missing?.length) {
    return (
      <div className="text-center text-muted-foreground py-8" data-testid="trajectory-missing">
        The trajectory needs {data.missing.join(", ")} in the nutrition profile.
      </div>
    );
  }
  if (!data || !data.profile || !data.weights?.length) return <div className="text-center text-muted-foreground py-8">No data available</div>;

  const { profile, weights, goalLine, trendPrediction: _trendPrediction, calPredicted, dailyDeficits, goalDeficit } = data;

  // Merge weights and projection into one dataset for the chart
  // Only show weights from last 3 months
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  const recentWeights = weights.filter(w => new Date(w.date) >= threeMonthsAgo);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chartData: any[] = [];
  const dateSet = new Set<string>();

  for (const w of recentWeights) {
    dateSet.add(w.date);
    chartData.push({ date: w.date, actual: w.weight, smoothed: w.smoothed, bf: w.bf, smoothedBf: w.smoothedBf });
  }
  const { trendAnchor: anchor, trendLinB: linB, trendC2Raw: c2Raw, trendLastDate: lastDateStr } = profile;
  if (anchor && linB && lastDateStr) {
    const lastDateMs = new Date(lastDateStr + "T12:00").getTime();
    for (let dayNum = 0; dayNum <= PREDICTION_DAYS; dayNum += 7) {
      const d = new Date(lastDateMs + dayNum * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const predicted = predictedWeight({ anchor, perDay: linB, bend: c2Raw || 0 }, dayNum);
      const predWeight = Math.round(predicted * 10) / 10;
      if (predWeight <= profile.targetWeight) {
        // Add final point at target and stop
        const existing = chartData.find((dd) => dd.date === dateStr);
        if (existing) { existing.trendWeight = profile.targetWeight; existing.trendBf = profile.targetBf; }
        else { chartData.push({ date: dateStr, trendWeight: profile.targetWeight, trendBf: profile.targetBf }); dateSet.add(dateStr); }
        break;
      }
      const predFat = Math.max(0, predWeight - profile.ffm);
      const predBf = Math.round((predFat / Math.max(predWeight, 1)) * 1000) / 10;
      const existing = chartData.find((dd) => dd.date === dateStr);
      if (existing) { existing.trendWeight = predWeight; existing.trendBf = predBf; }
      else { chartData.push({ date: dateStr, trendWeight: predWeight, trendBf: predBf }); dateSet.add(dateStr); }
    }
    // Connect to smoothed at anchor point
    if (recentWeights.length > 0) {
      const lastActual = recentWeights[recentWeights.length - 1];
      const overlap = chartData.find((dd) => dd.date === lastActual.date);
      if (overlap) { overlap.trendWeight = overlap.smoothed; overlap.trendBf = overlap.smoothedBf; }
    }
  }

  // Goal line: straight from the first tracked day to the target. That day can be months before the
  // weigh-ins shown, so the line starts at the first day of the chart, and one that
  // ended before that day is not drawn (#1443).
  const firstShown = chartData.map((d) => d.date as string).sort()[0];
  const goalShown = goalLineFrom(goalLine || [], firstShown);
  for (const g of goalShown) {
    const existing = chartData.find((d) => d.date === g.date);
    if (existing) { existing.goalWeight = g.weight; existing.goalBf = g.bf; }
    else { chartData.push({ date: g.date, goalWeight: g.weight, goalBf: g.bf }); dateSet.add(g.date); }
  }

  // A time axis, so a week has the same width everywhere (#1443).
  for (const d of chartData) d.t = dayTime(d.date);
  chartData.sort((a, b) => a.t - b.t);
  const xTicks = chartData.length ? timeTicks(chartData[0].t, chartData[chartData.length - 1].t, 7) : [];

  // Interpolation helpers for tooltips — compute goal/prediction at any date
  const goalStart = goalLine?.[0];
  const cumulativeDays = dailyDeficits.filter((d) => !profile.window?.start || d.date >= profile.window.start);
  const goalEnd = goalLine?.[1];
  const interpolateGoal = (dateStr: string): number | null => {
    if (!goalStart || !goalEnd) return null;
    const t = daysBetween(goalStart.date, dateStr) / daysBetween(goalStart.date, goalEnd.date);
    if (t < 0 || t > 1) return null;
    return Math.round((goalStart.weight + (goalEnd.weight - goalStart.weight) * t) * 10) / 10;
  };
  const interpolateGoalBf = (dateStr: string): number | null => {
    if (!goalStart || !goalEnd) return null;
    const t = daysBetween(goalStart.date, dateStr) / daysBetween(goalStart.date, goalEnd.date);
    if (t < 0 || t > 1) return null;
    return Math.round((goalStart.bf + (goalEnd.bf - goalStart.bf) * t) * 10) / 10;
  };
  const interpolatePrediction = (dateStr: string): number | null => {
    if (!anchor || !linB || !lastDateStr) return null;
    const days = daysBetween(lastDateStr, dateStr);
    if (days < 0) return null;
    const val = predictedWeight({ anchor, perDay: linB, bend: c2Raw || 0 }, days);
    return val <= profile.targetWeight ? null : Math.round(val * 10) / 10;
  };
  const interpolatePredBf = (dateStr: string): number | null => {
    const w = interpolatePrediction(dateStr);
    if (w == null) return null;
    const fat = Math.max(0, w - profile.ffm);
    return Math.round((fat / w) * 1000) / 10;
  };

  const _showCalPredicted = (calPredicted?.length ?? 0) >= 7;

  // Format date for X axis
  const formatDate = (date: string) => {
    const d = new Date(date + "T12:00:00");
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  const fmtDate = (d: string) => {
    const s = String(d).slice(0, 10);
    return new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  // Trend-based "on track" assessment: compare actual rate to goal rate
  const actualRate = Math.abs(profile.trendSlope || 0);
  const goalRate = profile.weeklyRate;
  const rateRatio = goalRate != null && goalRate > 0 ? actualRate / goalRate : 0;
  const trendOnTrack = profile.trendSlope < 0 && rateRatio >= 0.8; // losing at >=80% of goal rate
  const trendBehind = profile.trendSlope < 0 && rateRatio >= 0.3 && rateRatio < 0.8;
  // Predicted target date at current pace
  const predictedWeeks = actualRate > 0 ? profile.fatToLose / actualRate : Infinity;
  const predictedDate = actualRate > 0 ? (() => {
    const d = new Date();
    d.setDate(d.getDate() + Math.round(predictedWeeks * 7));
    return d.toISOString().slice(0, 10);
  })() : null;

  const statusColor = profile.targetDatePassed ? "text-rose-500"
    : trendOnTrack ? "text-green-500"
    : trendBehind ? "text-amber-500"
    : "text-rose-500";

  const statusText = profile.targetDatePassed
    ? "Target date passed \u2014 adjust goal"
    : trendOnTrack
      ? `On track \u00b7 goal ${fmtDate(profile.targetDate)} (${profile.daysRemaining}d)`
      : predictedDate
        ? `Behind pace \u00b7 goal ${fmtDate(profile.targetDate)} \u00b7 at current rate: ${fmtDate(predictedDate)}`
        : `Behind pace \u00b7 goal ${fmtDate(profile.targetDate)} (${profile.daysRemaining}d)`;

  return (
    <div className="space-y-4">
      {/* Status card */}
      <Card>
        <CardContent className="py-4">
          <div className="grid grid-cols-2 gap-4 text-center">
            <div>
              <div className="text-2xl font-bold tabular-nums">{profile.latestActualWeight}kg</div>
              <div className="text-[10px] text-muted-foreground">avg {profile.currentWeight}kg &middot; &rarr; {profile.targetWeight}kg</div>
            </div>
            <div>
              <div className="text-2xl font-bold tabular-nums">{profile.latestActualBf || profile.currentBf}%</div>
              <div className="text-[10px] text-muted-foreground">&rarr; {profile.targetBf}% BF</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mt-3 text-xs">
            <span className="text-muted-foreground" data-testid="bodycomp-deficit-header">
              deficit: {profile.deficit}/day goal
              {profile.window && !profile.window.active ? (
                // No counted day inside the gap: there is no current average to claim (#728).
                <span className="text-muted-foreground">{" · "}{profile.window.label}</span>
              ) : profile.closedDeficitDays > 0 ? (
                <span className={profile.avgActualDeficit >= profile.deficit * 0.9 ? "text-green-500" : "text-amber-500"}>
                  {" · "}{profile.avgActualDeficit}/day avg{profile.window ? ` (${profile.window.label})` : ` (${profile.closedDeficitDays}d)`}
                </span>
              ) : null}
            </span>
            <span className="text-muted-foreground">&middot;</span>
            <span className="text-muted-foreground">{profile.fatToLose}kg to lose</span>
            {profile.weeklyRate != null && (
              <>
                <span className="text-muted-foreground">&middot;</span>
                <span className="text-muted-foreground">{profile.weeklyRate}kg/wk goal</span>
              </>
            )}
            {profile.trendSlope !== 0 && (
              <>
                <span className="text-muted-foreground">&middot;</span>
                <span className={profile.trendSlope < 0 && profile.weeklyRate != null && Math.abs(profile.trendSlope) >= profile.weeklyRate * 0.8 ? "text-green-500" : "text-amber-500"}>
                  {profile.trendSlope < 0 ? `${Math.abs(profile.trendSlope)}kg/wk losing` : `+${profile.trendSlope}kg/wk gaining`}
                </span>
              </>
            )}
            <span className="text-muted-foreground">&middot;</span>
            <span className={`font-medium ${statusColor}`}>{statusText}</span>
          </div>
          {profile.window?.active && profile.window.estimate && (
            <div className="text-[10px] text-center text-muted-foreground mt-1" data-testid="bodycomp-estimate">
              {profile.window.estimate}
            </div>
          )}
          {profile.targetDatePassed && (
            <div className="text-[10px] text-center text-rose-500 mt-1">
              Consider extending your target date or adjusting your goal
            </div>
          )}
          {!profile.onTrack && !profile.targetDatePassed && (
            <div className="text-[10px] text-center text-amber-500 mt-1">
              Need {profile.requiredDeficit} kcal/day deficit to hit {fmtDate(profile.targetDate)}
            </div>
          )}
          {profile.energyDensity && (
            <div className="text-[10px] text-center text-muted-foreground mt-1" data-testid="bodycomp-energy-density">
              {profile.energyDensity.text}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Weight chart */}
      <Card data-testid="weight-trajectory">
        <CardContent className="py-4">
          <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-3">Weight Trajectory</div>
          <div className="flex items-center gap-3 text-[10px] text-muted-foreground mb-2">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#3b82f6]" />actual</span>
            <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#3b82f6]" />smoothed</span>
            <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed #3b82f6"}} />predicted</span>
            {goalShown.length > 0 && <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#f97316]" />goal</span>}
            <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed rgba(255,255,255,0.5)"}} />target</span>
          </div>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" opacity={0.3} />
                <XAxis
                  dataKey="t"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  ticks={xTicks}
                  tickFormatter={(t: number) => formatDate(timeDay(t))}
                  tick={{ fontSize: 12, fill: "rgba(255,255,255,0.6)" }}
                  interval="preserveStartEnd"
                  angle={0}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: "rgba(255,255,255,0.6)" }}
                  domain={[Math.floor(profile.targetWeight - 2), Math.ceil(profile.currentWeight + 2)]}
                  tickCount={6}
                  tickFormatter={(v: number) => `${v}kg`}
                />
                <Tooltip
                  content={({ active, label }: ChartTooltipProps) => {
                    if (!active) return null;
                    const point = chartData.find((d) => d.t === Number(label));
                    if (!point) return null;
                    const goal = point.goalWeight ?? interpolateGoal(point.date);
                    const pred = point.trendWeight ?? interpolatePrediction(point.date);
                    return (
                      <div style={{ backgroundColor: "rgba(10,10,12,0.95)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "8px", padding: "8px 12px", fontSize: "12px" }}>
                        <div style={{ fontWeight: "bold", marginBottom: 4 }}>{formatDate(point.date)}</div>
                        {point.actual != null && <div style={{ color: "#3b82f6" }}>Weigh-in: {point.actual} kg</div>}
                        {point.smoothed != null && <div style={{ color: "#3b82f6" }}>Smoothed: {point.smoothed} kg</div>}
                        {pred != null && <div style={{ color: "#3b82f6", opacity: point.trendWeight != null ? 1 : 0.7 }}>Predicted: {pred} kg</div>}
                        {goal != null && <div style={{ color: "#f97316", opacity: point.goalWeight != null ? 1 : 0.7 }}>Goal: {goal} kg</div>}
                        {pred != null && goal != null && (
                          <div style={{ color: pred <= goal ? "#22c55e" : "#f59e0b", fontSize: 11, marginTop: 2, borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 3 }}>
                            {pred <= goal
                              ? `${(goal - pred).toFixed(1)}kg ahead of goal`
                              : `${(pred - goal).toFixed(1)}kg behind goal`}
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                <ReferenceLine y={profile.targetWeight} stroke="rgba(255,255,255,0.5)" strokeDasharray="5 5" label={{ value: `${profile.targetWeight}kg`, position: "right", fontSize: 10, fill: "rgba(255,255,255,0.5)" }} />
                {/* Goal line: orange straight from first weigh-in to target */}
                <Line type="linear" dataKey="goalWeight" stroke="#f97316" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                {/* Actual weigh-in dots */}
                <Line type="monotone" dataKey="actual" stroke="#3b82f6" dot={{ r: 3, fill: "#3b82f6" }} strokeWidth={0} connectNulls={false} />
                {/* Smoothed line */}
                <Line type="monotone" dataKey="smoothed" stroke="#3b82f6" strokeWidth={2} dot={false} connectNulls={true} />
                {/* Predicted trend: blue dashed from last data point */}
                <Line type="monotone" dataKey="trendWeight" stroke="#3b82f6" strokeWidth={2} strokeDasharray="8 4" dot={false} connectNulls isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* BF% chart */}
      <Card>
        <CardContent className="py-4">
          <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-3">Body Fat % Trajectory</div>
          <div className="flex items-center gap-3 text-[10px] text-muted-foreground mb-2">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#3b82f6]" />actual</span>
            <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#3b82f6]" />smoothed</span>
            <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed #3b82f6"}} />predicted</span>
            {goalShown.length > 0 && <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#f97316]" />goal</span>}
            <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed rgba(255,255,255,0.5)"}} />target</span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" opacity={0.3} />
                <XAxis
                  dataKey="t"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  ticks={xTicks}
                  tickFormatter={(t: number) => formatDate(timeDay(t))}
                  tick={{ fontSize: 12, fill: "rgba(255,255,255,0.6)" }}
                  interval="preserveStartEnd"
                  angle={0}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: "rgba(255,255,255,0.6)" }}
                  domain={[Math.floor(profile.targetBf - 2), Math.ceil(profile.currentBf + 2)]}
                  tickCount={5}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip
                  content={({ active, label }: ChartTooltipProps) => {
                    if (!active) return null;
                    const point = chartData.find((d) => d.t === Number(label));
                    if (!point) return null;
                    const goal = point.goalBf ?? interpolateGoalBf(point.date);
                    const pred = point.trendBf ?? interpolatePredBf(point.date);
                    return (
                      <div style={{ backgroundColor: "rgba(10,10,12,0.95)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "8px", padding: "8px 12px", fontSize: "12px" }}>
                        <div style={{ fontWeight: "bold", marginBottom: 4 }}>{formatDate(point.date)}</div>
                        {point.bf != null && <div style={{ color: "#3b82f6" }}>BF%: {point.bf}%</div>}
                        {point.smoothedBf != null && <div style={{ color: "#3b82f6" }}>Smoothed: {point.smoothedBf}%</div>}
                        {pred != null && <div style={{ color: "#3b82f6", opacity: 0.7 }}>Predicted: {pred}%</div>}
                        {goal != null && <div style={{ color: "#f97316", opacity: 0.7 }}>Goal: {goal}%</div>}
                      </div>
                    );
                  }}
                />
                <ReferenceLine y={profile.targetBf} stroke="rgba(255,255,255,0.5)" strokeDasharray="5 5" label={{ value: `${profile.targetBf}%`, position: "right", fontSize: 10, fill: "rgba(255,255,255,0.5)" }} />
                {/* Goal line BF% */}
                <Line type="linear" dataKey="goalBf" stroke="#f97316" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                {/* Actual BF% dots */}
                <Line type="monotone" dataKey="bf" stroke="#3b82f6" dot={{ r: 3, fill: "#3b82f6" }} strokeWidth={0} connectNulls={false} />
                {/* Smoothed BF% */}
                <Line type="monotone" dataKey="smoothedBf" stroke="#3b82f6" strokeWidth={2} dot={false} connectNulls={true} />
                {/* Predicted BF% trend */}
                <Line type="monotone" dataKey="trendBf" stroke="#3b82f6" strokeWidth={2} strokeDasharray="8 4" dot={false} connectNulls isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Burn vs Eaten chart */}
      {dailyDeficits && dailyDeficits.length > 0 && (() => {
        // Add goal line per day (burn - 800) and eaten dot color
        const chartData = dailyDeficits.map(d => ({
          ...d,
          goalLine: Math.max(0, d.totalBurn - goalDeficit),
          eatenDot: d.consumed, // separate key for scatter overlay
          // A day outside the current window is context, not a sum: fade it (#728).
          barOpacity: d.inWindow === false ? 0.3 : 1 }));
        const outside = chartData.filter(d => d.inWindow === false).length;
        return (
        <Card>
          <CardContent className="py-4">
            <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-3">Burn vs Eaten</div>
            {profile.window && (
              <div className="text-[10px] text-muted-foreground mb-2" data-testid="bodycomp-burn-window">
                {profile.window.active ? `Summed ${profile.window.label}` : profile.window.label}
                {outside > 0 ? ` · ${outside} faded day${outside === 1 ? "" : "s"} outside the current window` : ""}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground mb-2">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#94a3b8]" />BMR</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#14b8a6]" />activity</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#3b82f6]" />run</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#f97316]" />gym</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#22c55e]" />eaten</span>
              <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed rgba(255,255,255,0.4)"}} />goal</span>
            </div>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" opacity={0.3} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(label) => formatDate(String(label))}
                    tick={{ fontSize: 11, fill: "rgba(255,255,255,0.6)" }}
                    interval={Math.max(0, Math.floor(dailyDeficits.length / 6))}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "rgba(255,255,255,0.6)" }}
                    tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`}
                    domain={[0, 'auto']}
                  />
                  <Tooltip
                    content={({ active, payload, label }: ChartTooltipProps) => {
                      if (!active || !payload?.length) return null;
                      const day = chartData.find(d => d.date === label);
                      if (!day) return null;
                      const isDeficit = day.deficit < 0;
                      const beatGoal = day.deficit <= -goalDeficit;
                      const dayLabel = new Date(String(label) + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
                      return (
                        <div style={{
                          backgroundColor: "rgba(10,10,12,0.95)",
                          border: "1px solid rgba(255,255,255,0.15)",
                          borderRadius: "8px",
                          padding: "10px 14px",
                          fontSize: "12px",
                          minWidth: 220 }}>
                          <div style={{ fontWeight: "bold", marginBottom: 6, display: "flex", justifyContent: "space-between" }}>
                            <span>{dayLabel}</span>
                            <span style={{ fontSize: 10, opacity: 0.5 }}>{day.source === "estimated" ? "YOUR ESTIMATE" : day.source === "extrapolated" ? "ESTIMATED" : day.source === "partial" ? "PARTLY LOGGED" : day.isToday ? "IN PROGRESS" : day.closed ? "CLOSED" : "OPEN"}</span>
                          </div>
                          <div style={{ borderBottom: "1px solid rgba(255,255,255,0.1)", paddingBottom: 4, marginBottom: 4 }}>
                            <div style={{ display: "flex", justifyContent: "space-between" }}>
                              <span style={{ fontWeight: 600 }}>BURNED</span>
                              <span style={{ fontWeight: 600 }}>{day.totalBurn.toLocaleString("en-US")}</span>
                            </div>
                            <div style={{ color: "#94a3b8", display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                              <span>BMR</span><span>{day.bmr.toLocaleString("en-US")}</span>
                            </div>
                            <div style={{ color: "#14b8a6", display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                              <span>Daily activity</span><span>+{day.dailyActivity.toLocaleString("en-US")}</span>
                            </div>
                            {day.runCal > 0 && (
                              <div style={{ color: "#3b82f6", display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                                <span>Run ({day.runDistKm}km)</span><span>+{day.runCal.toLocaleString("en-US")}</span>
                              </div>
                            )}
                            {day.gymCal > 0 && (
                              <div style={{ color: "#f97316", display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                                <span>Gym{day.gymTitle ? ` (${day.gymTitle})` : ""}</span><span>+{day.gymCal.toLocaleString("en-US")}</span>
                              </div>
                            )}
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.1)", paddingBottom: 4, marginBottom: 4 }}>
                            <span style={{ fontWeight: 600 }}>EATEN</span>
                            <span style={{ fontWeight: 600 }}>{day.consumed.toLocaleString("en-US")}</span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                            <span>DEFICIT</span>
                            <span style={{ color: isDeficit ? "#22c55e" : "#ef4444" }}>
                              {day.deficit > 0 ? "+" : ""}{day.deficit.toLocaleString("en-US")} / &minus;{goalDeficit}
                            </span>
                          </div>
                          {day.closed && (
                            <div style={{ fontSize: 10, marginTop: 2, color: beatGoal ? "#22c55e" : "#f59e0b" }}>
                              {beatGoal
                                ? `✓ beat goal by ${Math.abs(day.deficit + goalDeficit).toLocaleString("en-US")}`
                                : isDeficit
                                  ? `${(goalDeficit + day.deficit).toLocaleString("en-US")} short of goal`
                                  : `surplus day`}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  {/* Stacked burn bars */}
                  <Bar dataKey="bmr" stackId="burn" fill="#94a3b8" radius={[0, 0, 0, 0]}>
                    {chartData.map((d, i) => <Cell key={i} fillOpacity={d.barOpacity} />)}
                  </Bar>
                  <Bar dataKey="dailyActivity" stackId="burn" fill="#14b8a6" radius={[0, 0, 0, 0]}>
                    {chartData.map((d, i) => <Cell key={i} fillOpacity={d.barOpacity} />)}
                  </Bar>
                  <Bar dataKey="runCal" stackId="burn" fill="#3b82f6" radius={[0, 0, 0, 0]}>
                    {chartData.map((d, i) => <Cell key={i} fillOpacity={d.barOpacity} />)}
                  </Bar>
                  <Bar dataKey="gymCal" stackId="burn" fill="#f97316" radius={[4, 4, 0, 0]}>
                    {chartData.map((d, i) => <Cell key={i} fillOpacity={d.barOpacity} />)}
                  </Bar>
                  {/* Goal line (burn - 800) */}
                  <Line type="stepAfter" dataKey="goalLine" stroke="rgba(255,255,255,0.6)" strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={true} />
                  {/* Eaten dots */}
                  <Line type="monotone" dataKey="eatenDot" stroke="none" strokeWidth={0} dot={(props) => {
                    const { cx, cy, payload } = props;
                    if (payload.eatenDot == null || payload.eatenDot === 0) return <></>;
                    const deficit = payload.deficit;
                    const fill = deficit <= -goalDeficit ? "#22c55e" : deficit < 0 ? "#f59e0b" : "#ef4444";
                    // An estimated day (soma#891, #1293) is a hollow dot: the value is an estimate, not a log.
                    const est = isEstimate(payload.source);
                    return <circle cx={cx} cy={cy} r={5} fill={est ? "none" : fill} stroke={est ? fill : "rgba(0,0,0,0.5)"} strokeWidth={1.5} />;
                  }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
        );
      })()}

      {/* Cumulative Deficit Trajectory — full card, from the first day of the current window */}
      {dailyDeficits && dailyDeficits.length > 0 && (
        <Card>
          <CardContent className="py-4">
            <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-3">Cumulative Deficit</div>
            {profile.window && (
              <div className="text-[10px] text-muted-foreground mb-2" data-testid="bodycomp-cumulative-window">
                {profile.window.active
                  ? `Summed ${profile.window.label}`
                  : `${profile.window.label}${profile.window.start ? ` · last window ${profile.window.start} → ${profile.window.end}, ${profile.window.countedDays} counted day${profile.window.countedDays === 1 ? "" : "s"}` : ""}`}
              </div>
            )}
            <div className="flex items-center gap-3 text-[10px] text-muted-foreground mb-2">
              <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#3b82f6]" />actual</span>
              <span className="flex items-center gap-1"><span className="w-4 h-0.5 bg-[#f97316]" />goal pace (&minus;{goalDeficit}/day)</span>
              <span className="flex items-center gap-1"><span className="w-4 h-0.5" style={{borderTop: "2px dashed rgba(255,255,255,0.5)"}} />target deficit</span>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={(() => {
                  // The chart begins with the current window. Nothing is summed before it (#1455).
                  const _totalDeficitNeeded = -Math.round((profile.fatToLose || 5.5) * (profile.energyDensity?.kcalPerKg ?? KCAL_PER_KG_FAT));
                  const deficitData: { date: string; cumulative: number | null; goalPace: number | null; source?: string }[] = [];
                  // Add actual deficit data points
                  for (const d of cumulativeDays) {
                    deficitData.push({ date: d.date, cumulative: d.cumulative, goalPace: null, source: d.source });
                  }
                  // Add goal pace line: daily samples so it renders as a smooth straight line
                  // Goal pace runs over the current window only: from its first counted
                  // day to its last (+14 days while it is still active) (#728).
                  const winStart = profile.window?.start ?? goalStart?.date ?? null;
                  const winEnd = profile.window?.end ?? (dailyDeficits.length ? dailyDeficits[dailyDeficits.length - 1].date : null);
                  if (winStart && winEnd) {
                    const startMs = new Date(winStart + "T12:00").getTime();
                    const lastDataMs = new Date(winEnd + "T12:00").getTime();
                    const endMs = lastDataMs + (profile.window && !profile.window.active ? 0 : 14) * 86400000;
                    for (let ms = startMs; ms <= endMs; ms += 86400000) { // daily, not weekly
                      const dateStr = new Date(ms).toISOString().slice(0, 10);
                      const days = (ms - startMs) / 86400000;
                      const existing = deficitData.find(dd => dd.date === dateStr);
                      if (existing) existing.goalPace = Math.round(-goalDeficit * days);
                      else deficitData.push({ date: dateStr, cumulative: null, goalPace: Math.round(-goalDeficit * days) });
                    }
                  }
                  deficitData.sort((a, b) => a.date.localeCompare(b.date));
                  return deficitData;
                })()} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" opacity={0.3} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDate}
                    tick={{ fontSize: 11, fill: "rgba(255,255,255,0.6)" }}
                    interval={Math.max(1, Math.floor(cumulativeDays.length / 6))}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "rgba(255,255,255,0.6)" }}
                    tickFormatter={(v: number) => Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`}
                  />
                  <Tooltip
                    content={({ active, label }: ChartTooltipProps) => {
                      if (!active) return null;
                      const day = dailyDeficits.find(d => d.date === label);
                      // Interpolate goal pace
                      let goalPaceVal: number | null = null;
                      if (goalStart) {
                        const paceStart = profile.window?.start ?? goalStart.date;
                        const days = (new Date(String(label) + "T12:00").getTime() - new Date(paceStart + "T12:00").getTime()) / 86400000;
                        if (days >= 0) goalPaceVal = Math.round(-goalDeficit * days);
                      }
                      return (
                        <div style={{ backgroundColor: "rgba(10,10,12,0.95)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "8px", padding: "8px 12px", fontSize: "12px" }}>
                          <div style={{ fontWeight: "bold", marginBottom: 4 }}>{formatDate(String(label))}</div>
                          {day && day.cumulative != null && <div style={{ color: "#3b82f6" }}>Actual: {day.cumulative.toLocaleString("en-US")} kcal</div>}
                          {day && day.cumulative == null && <div style={{ color: "rgba(255,255,255,0.6)" }}>Not counted (outside the current window)</div>}
                          {goalPaceVal != null && <div style={{ color: "#f97316" }}>Goal pace: {goalPaceVal.toLocaleString("en-US")} kcal</div>}
                          {day && day.cumulative != null && goalPaceVal != null && (
                            <div style={{ color: day.cumulative <= goalPaceVal ? "#22c55e" : "#f59e0b", fontSize: 11, marginTop: 2, borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 3 }}>
                              {day.cumulative <= goalPaceVal
                                ? `${(goalPaceVal - day.cumulative).toLocaleString("en-US")} kcal ahead`
                                : `${(day.cumulative - goalPaceVal).toLocaleString("en-US")} kcal behind`}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
                  <Line type="linear" dataKey="goalPace" stroke="#f97316" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  <Line type="monotone" dataKey="cumulative" stroke="#3b82f6" strokeWidth={2} dot={(props) => {
                    const { cx, cy, payload, key } = props;
                    if (payload.cumulative == null) return <g key={key} />;
                    // Hollow where the day was estimated (soma#891, #1293).
                    const est = isEstimate(payload.source);
                    return <circle key={key} cx={cx} cy={cy} r={3} fill={est ? "#0b1220" : "#3b82f6"} stroke="#3b82f6" strokeWidth={1.5} />;
                  }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

    </div>
  );
}
