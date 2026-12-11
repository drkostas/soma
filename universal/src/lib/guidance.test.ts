import { describe, it, expect } from "vitest";
import { floorNote, moduleParts, phaseText, proteinText, showInjuryCard, sinceText, type InjuryState } from "./injury";
import { carbText, proteinText as taperProtein, taperNote, whenText, type Taper } from "./taper";

const active: NonNullable<InjuryState["active"]> = {
  injury: { id: 3, injuryDate: "2026-12-01", type: "tendon", notes: "left calf" },
  phase: "subacute",
  daysSince: 10,
  proteinGPerKg: 1.8,
  proteinG: 144,
  module: { label: "Tendon and ligament", supplements: ["collagen", "vitamin C"], rationale: "Collagen with vitamin C before loading." },
};

describe("the injury card", () => {
  it("shows in the injured mode, or while an injury is open, and not otherwise", () => {
    expect(showInjuryCard(null)).toBe(false);
    expect(showInjuryCard({ mode: "standard", active: null })).toBe(false);
    expect(showInjuryCard({ mode: "injured", active: null })).toBe(true);
    expect(showInjuryCard({ mode: "standard", active })).toBe(true);
  });

  it("writes the phase with the day number counted from 1", () => {
    expect(phaseText(active)).toBe("Healing, up to 6 weeks (day 11)");
    expect(phaseText({ ...active, phase: "acute", daysSince: 0 })).toBe("Acute, the first 10 days (day 1)");
    expect(sinceText(active)).toBe("since 1 Dec");
  });

  it("gives the protein per kg, with the grams only when there is a weight", () => {
    expect(proteinText(active)).toBe("1.8 g per kg (144 g)");
    expect(proteinText({ ...active, proteinG: null })).toBe("1.8 g per kg");
  });

  it("names the supplements, and leaves the sentence out when there are none", () => {
    expect(moduleParts(active)).toEqual({
      label: "Tendon and ligament. ",
      supplements: "Supplements that help, collagen and vitamin C. ",
      rationale: "Collagen with vitamin C before loading.",
    });
    expect(moduleParts({ ...active, module: { ...active.module, supplements: [] } }).supplements).toBe("");
  });

  it("says the targets stay, and what the injured mode adds", () => {
    expect(floorNote("injured")).toMatch(/injured mode's energy floor is already in them\.$/);
    expect(floorNote("standard")).toMatch(/would also raise the energy floor while you heal\.$/);
  });
});

const taper = (over: Partial<Taper> = {}): Taper => ({
  raceDate: "2026-12-20",
  daysToRace: 9,
  phase: "volume_taper",
  carbGPerKg: 6,
  proteinGPerKg: 1.6,
  carbG: 480,
  proteinG: 128,
  weightKg: 80,
  ...over,
});

describe("the taper card", () => {
  it("says when the race is, before it, on the day and after it", () => {
    expect(whenText(taper())).toBe("Race on 20 Dec, in 9 days");
    expect(whenText(taper({ daysToRace: 1 }))).toBe("Race on 20 Dec, in 1 day");
    expect(whenText(taper({ daysToRace: 0 }))).toBe("Race today, 20 Dec");
    expect(whenText(taper({ daysToRace: -2 }))).toBe("Race was on 20 Dec, 2 days before this day");
    expect(whenText(taper({ daysToRace: -1 }))).toBe("Race was on 20 Dec, 1 day before this day");
  });

  it("gives carbs and protein per kg, and says why there are no grams without a weigh-in", () => {
    expect(carbText(taper())).toBe("6 g per kg (480 g)");
    expect(taperProtein(taper())).toBe("1.6 g per kg (128 g)");
    expect(taperNote(taper())).toBe("Guidance only. The day's targets stay as they are.");
    expect(taperNote(taper({ weightKg: null, carbG: null, proteinG: null }))).toBe(
      "Guidance only. The day's targets stay as they are. With no weigh-in, the grams are not worked out.",
    );
    expect(carbText(taper({ carbG: null }))).toBe("6 g per kg");
  });
});
