import { describe, expect, it } from "vitest";
import { checkProfilePatch } from "./nutrition-profile";

const TODAY = "2026-12-23";

describe("checkProfilePatch", () => {
  it("takes a value inside its range, also as text", () => {
    expect(checkProfilePatch({ target_bf_pct: "14.5" }, TODAY)).toEqual({ ok: true, values: { target_bf_pct: 14.5 } });
    expect(checkProfilePatch({ sex: "female" }, TODAY)).toEqual({ ok: true, values: { sex: "female" } });
  });

  it("refuses a value outside its range with a reason for that setting", () => {
    expect(checkProfilePatch({ height_cm: 251 }, TODAY)).toMatchObject({ ok: false, errors: { height_cm: expect.stringContaining("between 100 and 250") } });
    expect(checkProfilePatch({ height_cm: 250 }, TODAY).ok).toBe(true);
  });

  it("takes a goal date after the person's day only, and lets it be cleared", () => {
    expect(checkProfilePatch({ target_date: TODAY }, TODAY).ok).toBe(false);
    expect(checkProfilePatch({ target_date: "2026-12-24" }, TODAY).ok).toBe(true);
    expect(checkProfilePatch({ target_date: "" }, TODAY)).toEqual({ ok: true, values: { target_date: null } });
  });

  it("refuses to empty a setting the plan needs", () => {
    expect(checkProfilePatch({ target_bf_pct: "" }, TODAY)).toMatchObject({ ok: false, errors: { target_bf_pct: "this one cannot be empty" } });
  });

  it("refuses a setting soma does not read", () => {
    expect(checkProfilePatch({ step_goal: 9000 }, TODAY).ok).toBe(false);
    expect(checkProfilePatch({ deficit_mode: "bulk" }, TODAY).ok).toBe(false);
  });
});
