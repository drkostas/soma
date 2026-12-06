/**
 * The words the training graph shows about the readiness weights (#1284): which weights the morning
 * score uses and why, and how each signal went with the athlete's runs.
 */

export interface CalibrationView {
  phase: number;
  dataDays: number;
  weights: Record<string, number>;
  forceEqual: boolean;
  /** The score uses weights that are not all equal. */
  personal?: boolean;
  /** Days that paired a morning reading with a run, or null before the first calibration. */
  pairedDays?: number | null;
  /** Equal weights until this many paired days. */
  minPairedDays?: number;
  /** How many paired days the equal weights count as: the weights move paired / (paired + priorDays) of the way. */
  priorDays?: number;
  /** Each signal's correlation with how the runs went, with its sign. */
  correlations?: Record<string, number> | null;
}

const LABELS: Record<string, string> = { rhr: "resting HR", hrv: "HRV", bb: "body battery", sleep: "sleep" };

/** Which weights the score uses, and why. */
export function weightsLine(c: CalibrationView): string {
  if (c.forceEqual) return "Equal weights (your choice)";
  const paired = c.pairedDays ?? null;
  if (c.personal) {
    if (paired === null) return "Personal weights";
    if (!c.priorDays) return `Personal weights from ${paired} run days`;
    const way = Math.round((100 * paired) / (paired + c.priorDays));
    return `Personal weights from ${paired} run days, ${way}% of the way from equal`;
  }
  if (paired !== null && c.minPairedDays && paired < c.minPairedDays) {
    return `Equal weights until ${c.minPairedDays} run days back them (${paired} so far)`;
  }
  return "Equal weights";
}

/**
 * How each signal went with the runs, strongest first, or null before there is anything to show
 * (banister gives no correlation under ten paired days).
 */
export function linksLine(c: CalibrationView): string | null {
  const paired = c.pairedDays ?? null;
  if (!c.correlations || paired === null || paired < 10) return null;
  const parts = Object.entries(c.correlations)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([k, r]) => `${LABELS[k] ?? k} ${r < 0 ? "−" : "+"}${Math.abs(r).toFixed(2)}`);
  return `Link to how your runs went: ${parts.join(" · ")}`;
}
