import { describe, it, expect } from "vitest";
import { linksLine, weightsLine, type CalibrationView } from "./calibration-summary";

const base: CalibrationView = {
  phase: 4,
  dataDays: 290,
  weights: { hrv: 0.25, sleep: 0.25, rhr: 0.25, bb: 0.25 },
  forceEqual: false,
  personal: false,
  pairedDays: 51,
  minPairedDays: 10,
  priorDays: 50,
  correlations: { hrv: 0.146, sleep: -0.126, rhr: 0.253, bb: 0.069 },
};

describe("weightsLine", () => {
  it("says equal weights wait for enough run days, and how many so far", () => {
    expect(weightsLine({ ...base, pairedDays: 6 })).toBe("Equal weights until 10 run days back them (6 so far)");
  });

  it("names personal weights, what they rest on and how far they moved from equal", () => {
    expect(weightsLine({ ...base, personal: true })).toBe("Personal weights from 51 run days, 50% of the way from equal");
    expect(weightsLine({ ...base, personal: true, pairedDays: 150 })).toBe("Personal weights from 150 run days, 75% of the way from equal");
    expect(weightsLine({ ...base, personal: true, pairedDays: 120, priorDays: undefined })).toBe("Personal weights from 120 run days");
    expect(weightsLine({ ...base, personal: true, pairedDays: null })).toBe("Personal weights");
  });

  it("names the athlete's own choice first", () => {
    expect(weightsLine({ ...base, forceEqual: true, personal: false })).toBe("Equal weights (your choice)");
  });

  it("says plain equal weights before the first calibration and with no minimum", () => {
    expect(weightsLine({ ...base, pairedDays: null })).toBe("Equal weights");
    expect(weightsLine({ ...base, minPairedDays: 0 })).toBe("Equal weights");
  });
});

describe("linksLine", () => {
  it("lists each signal's link with its sign, strongest first", () => {
    expect(linksLine(base)).toBe("Link to how your runs went: resting HR +0.25 · HRV +0.15 · sleep −0.13 · body battery +0.07");
  });

  it("shows nothing before ten paired days or without correlations", () => {
    expect(linksLine({ ...base, pairedDays: 9 })).toBeNull();
    expect(linksLine({ ...base, pairedDays: null })).toBeNull();
    expect(linksLine({ ...base, correlations: null })).toBeNull();
  });
});
