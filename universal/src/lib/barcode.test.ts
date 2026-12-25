import { describe, expect, it, vi } from "vitest";
import { cameraAccess, firstBarcode } from "./barcode";

describe("firstBarcode", () => {
  it("passes on one code however often the camera reports it", () => {
    const onCode = vi.fn();
    const seen = firstBarcode(onCode);
    seen("3017620422003"); seen("3017620422003"); seen("96385074");
    expect(onCode.mock.calls).toEqual([["3017620422003"]]);
  });

  it("waits for a food barcode when something else is read first", () => {
    const onCode = vi.fn();
    const seen = firstBarcode(onCode);
    seen("https://example.org/3017620422003"); seen("123456"); seen("");
    expect(onCode).not.toHaveBeenCalled();
    seen("96385074");
    expect(onCode.mock.calls).toEqual([["96385074"]]);
  });
});

describe("cameraAccess", () => {
  it("asks while Android still allows it and sends to the settings after that", () => {
    expect(cameraAccess(null)).toBe("loading");
    expect(cameraAccess({ granted: true, canAskAgain: true })).toBe("granted");
    expect(cameraAccess({ granted: false, canAskAgain: true })).toBe("ask");
    expect(cameraAccess({ granted: false, canAskAgain: false })).toBe("settings");
  });
});
