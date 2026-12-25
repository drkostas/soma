import { describe, expect, it } from "vitest";
import { BEND_DAYS, BEND_LIMIT_KG, PREDICTION_DAYS, limitBend, predictedWeight } from "./weight-prediction";

describe("the predicted weight", () => {
  it("bends by at most the limit, however far the line is drawn", () => {
    for (const fitted of [0.05, 0.0002, -0.0002, -0.05]) {
      const line = { anchor: 80, perDay: 0, bend: limitBend(fitted) };
      for (let day = 0; day <= PREDICTION_DAYS; day++) {
        expect(Math.abs(predictedWeight(line, day) - 80)).toBeLessThanOrEqual(BEND_LIMIT_KG + 1e-9);
      }
      expect(Math.abs(predictedWeight(line, PREDICTION_DAYS) - 80)).toBeCloseTo(BEND_LIMIT_KG, 9);
    }
  });
  it("keeps a bend that is inside the limit", () => {
    expect(limitBend(0.0001)).toBe(0.0001);
    expect(predictedWeight({ anchor: 80, perDay: -0.05, bend: 0.0001 }, 10)).toBeCloseTo(80 - 0.5 + 0.01, 9);
  });
  it("goes on at the measured rate after the bend", () => {
    const line = { anchor: 80, perDay: -0.02, bend: 0.0002 };
    expect(predictedWeight(line, BEND_DAYS + 50) - predictedWeight(line, BEND_DAYS)).toBeCloseTo(-1, 9);
  });
});
