import type { TrajectoryPoint } from "./api";

/** A value the chart can draw: a finite VDOT above zero, else a gap. */
function drawable(v: number | null | undefined): number | null {
  return v != null && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The lines of the optimal-vs-actual trajectory, one value per day (gaps as null): the Banister
 * VDOT, the actual VDOT, and the Banister VDOT with the fatigue term left out, the VDOT with fresh
 * legs (#1320). The fresh-legs line is drawn only when the route sent it.
 */
export function trajectorySeries(points: TrajectoryPoint[]) {
  const optimal = points.map((p) => drawable(p.optimal));
  const actual = points.map((p) => drawable(p.actual));
  const fitnessOnly = points.map((p) => drawable(p.fitnessOnly));
  return { optimal, actual, fitnessOnly, hasFitnessOnly: fitnessOnly.some((v) => v != null) };
}
