/**
 * The diet mode card's words (#1334), the app's side of the web card in
 * web/components/diet-mode-card.tsx. Both read /api/nutrition/mode; the modes, their rules and
 * their numbers come from macro-engine-core on the server, so this file only turns the answer
 * into sentences. Kept free of React so a test can hold every sentence.
 */

/** One mode's own number (macro-engine-core's MODE_CALORIE_RULES plus the value in force). */
export interface ModeNumber {
  label: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  value: number;
  explanation: string;
}

export interface ModeOption {
  mode: string;
  label: string;
  tagline: string;
  description: string;
  rules: string[];
  current: boolean;
  allowed: boolean;
  reasonText: string | null;
  maxDurationDays: number | null;
  calories?: ModeNumber;
}

export interface ModeRails {
  rate: { status: string; rate7DayPct: number | null; softCap: number | null; hardCap: number | null; cutStartKnown: boolean };
  protein: { status: string; floorG: number | null; daysBelowFloor: number | null; daysCounted: number };
  counter: { status: string; days: number | null; thresholds: { softWarnDays: number; strongRecommendDays: number; hardStopDays: number } | null; daysCounted: number };
  plateau?: { status: string; type: string | null; daysStalled: number; slopeKgPerWk: number | null };
  refeed?: { pressure: number | null; suggested: boolean; targets: { kcal: number; proteinG: number; carbsG: number; fatG: number } | null };
}

export interface ModeResponse {
  state: { current: string; since: string | null; daysInMode: number | null; maxDurationDays: number | null; overLimitDays: number | null };
  tier: string | null;
  body: { bodyFatPct: number | null; bodyFatSource: string | null; weightKg: number; ffmKg: number | null } | null;
  options: ModeOption[] | null;
  rails?: ModeRails;
}

/** "800 kcal/day", "+2% of TDEE", "100 kcal/week". */
export function numberText(c: ModeNumber): string {
  if (c.unit === "% of TDEE") return `${c.value > 0 ? "+" : ""}${c.value}% of TDEE`;
  return `${c.value} ${c.unit}`;
}

/** How far one press of the stepper moves the number. */
export function numberStep(c: ModeNumber): number {
  return c.unit === "% of TDEE" ? 0.5 : c.unit === "kcal/week" ? 10 : 50;
}

/** "since 1 Sep, 100 days, 16 past the 84-day limit", or what is known of it. */
export function durationText(s: ModeResponse["state"]): string | null {
  if (s.since === null || s.daysInMode === null) return s.maxDurationDays ? `limit ${s.maxDurationDays} days` : null;
  const since = new Date(`${s.since}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  let text = `since ${since}, ${s.daysInMode} ${s.daysInMode === 1 ? "day" : "days"}`;
  if (s.maxDurationDays) {
    text += s.overLimitDays ? `, ${s.overLimitDays} past the ${s.maxDurationDays}-day limit` : ` of at most ${s.maxDurationDays}`;
  }
  return text;
}

export function bodyText(b: ModeResponse["body"], tier: string | null): string | null {
  if (!b || b.bodyFatPct === null) return null;
  return `Body fat ${b.bodyFatPct}% (the profile's estimate) at ${b.weightKg} kg${b.ffmKg ? `, fat-free mass ${b.ffmKg} kg` : ""}${tier ? `, tier ${tier}` : ""}`;
}

export type Tone = "ok" | "warn" | "muted";

/** The rails as lines of words, each with how much to worry. */
export function railLines(r: ModeRails): { label: string; text: string; tone: Tone }[] {
  const lines: { label: string; text: string; tone: Tone }[] = [];
  const rate = r.rate;
  if (rate.status !== "not_cutting") {
    const pct = rate.rate7DayPct === null ? null : `${rate.rate7DayPct < 0 ? "losing" : "gaining"} ${Math.abs(rate.rate7DayPct).toFixed(2)}% of body weight a week`;
    const text =
      rate.status === "unknown" ? "too few weigh-ins in the last 7 days to tell"
      : rate.status === "suppressed" ? `${pct}, not judged in the first 14 days of a cut`
      : rate.status === "red" ? `${pct}, over the ${rate.hardCap}% cap for two weeks`
      : rate.status === "yellow" ? `${pct}, over the ${rate.softCap}% a week the tier advises`
      : `${pct}, within the ${rate.softCap}% a week the tier advises`;
    lines.push({ label: "Weekly loss", text, tone: rate.status === "red" || rate.status === "yellow" ? "warn" : rate.status === "green" ? "ok" : "muted" });
  }
  const p = r.protein;
  lines.push({
    label: "Protein floor",
    text: p.status === "unknown"
      ? "no fully logged day in the last 7"
      : p.status === "amber"
        ? `${p.daysBelowFloor} days in a row under ${p.floorG} g`
        : `met (${p.floorG} g) on the last logged ${p.daysCounted === 1 ? "day" : "days"}`,
    tone: p.status === "amber" ? "warn" : p.status === "green" ? "ok" : "muted",
  });
  const c = r.counter;
  lines.push({
    label: "Deficit days",
    text: c.status === "unknown" || c.days === null || !c.thresholds
      ? "no fully logged days in the current run"
      : `${c.days} of a logged cut; a break is advised from ${c.thresholds.softWarnDays} and needed by ${c.thresholds.hardStopDays}`,
    tone: c.status === "warn" || c.status === "strong" || c.status === "hard_stop" ? "warn" : c.status === "green" ? "ok" : "muted",
  });
  const pl = r.plateau;
  if (pl) {
    const why: Record<string, string> = {
      water: "probably water held back",
      intake_creep: "probably more eaten than logged",
      adaptation: "the body adapting to the cut",
    };
    lines.push({
      label: "Plateau",
      text: pl.status === "unknown"
        ? "needs 3 weeks of weigh-ins and logged days to judge"
        : pl.status === "plateau"
          ? `weight flat for ${pl.daysStalled} days, ${why[pl.type ?? ""] ?? "cause unknown"}`
          : pl.status === "recomp"
            ? "weight flat while strength rises, which is recomposition"
            : `none, weight moving ${Math.abs(pl.slopeKgPerWk ?? 0).toFixed(2)} kg a week`,
      tone: pl.status === "plateau" ? "warn" : pl.status === "unknown" ? "muted" : "ok",
    });
  }
  const rf = r.refeed;
  if (rf && rf.pressure !== null) {
    const t = rf.targets;
    lines.push({
      label: "Refeed",
      text: rf.suggested
        ? `pressure ${rf.pressure} of 100, a refeed day is suggested${t ? ` (${t.kcal} kcal, ${t.proteinG} g protein, ${t.carbsG} g carbs, ${t.fatG} g fat)` : ""}`
        : `pressure ${rf.pressure} of 100, no refeed needed`,
      tone: rf.suggested ? "warn" : "ok",
    });
  }
  return lines;
}

/** The energy floor the plan route reports in its breakdown. */
export interface EnergyFloor {
  softFloor: number;
  hardFloor: number;
  breach: "none" | "soft" | "hard";
  ffmKg: number;
  mode: string;
  raisedFrom: number | null;
}

/** The floor's line under the burn breakdown, or null when the target is above it. */
export function floorNote(floor: EnergyFloor | null | undefined, deficit?: number, deficitPlanned?: number): string | null {
  if (!floor || floor.breach === "none") return null;
  if (floor.breach === "hard") {
    return `The target would be ${floor.raisedFrom}, under the ${floor.mode} mode's floor of ${floor.hardFloor} kcal for ${floor.ffmKg} kg of fat-free mass, so it is raised${deficit != null && deficitPlanned != null ? ` and the day's deficit is ${deficit} instead of ${deficitPlanned}` : ""}.`;
  }
  return `The target is under the resting burn of ${floor.softFloor} kcal for ${floor.ffmKg} kg of fat-free mass. The aggressive mode allows it down to ${floor.hardFloor}.`;
}

/** " (−800)", " (+300)" or "" for the goal beside the budget bar. */
export function goalDeficitText(deficit: number): string {
  if (deficit > 0) return ` (−${deficit})`;
  if (deficit < 0) return ` (+${-deficit})`;
  return "";
}
