import { cleanBarcode } from "macro-engine-core";

/** The barcodes printed on food. QR codes and shipping labels are left out, so the camera ignores them. */
export const FOOD_BARCODES = ["ean13", "ean8", "upc_a"] as const;

/** What the scanner shows for the camera permission: still being read, allowed, can be asked, or only the
 *  phone's own settings can change it (Android stops asking after two refusals). */
export type CameraAccess = "loading" | "granted" | "ask" | "settings";
export function cameraAccess(p: { granted: boolean; canAskAgain: boolean } | null): CameraAccess {
  if (!p) return "loading";
  if (p.granted) return "granted";
  return p.canAskAgain ? "ask" : "settings";
}

/**
 * Passes on the first food barcode and nothing after it. The camera reports the same code many times a
 * second until its view is gone, and each report would be another lookup.
 */
export function firstBarcode(onCode: (code: string) => void): (data: string) => void {
  let done = false;
  return (data) => {
    const code = cleanBarcode(data);
    if (done || !code) return;
    done = true;
    onCode(code);
  };
}
