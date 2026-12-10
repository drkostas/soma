/**
 * The diet mode (standard cut, aggressive cut, reverse diet, maintenance, lean bulk, injured), from
 * macro-engine-core's mode engine (#1289).
 *
 * The current mode is `nutrition_profile.deficit_mode`, which the plan route reads. Every change is
 * also logged with the day it took effect (`nutrition_mode_log`), and the start of a phase is
 * derived from that log: when the current mode began, and when the current cut began. A mode set
 * before the log existed has no row, so its start is null, which means unknown.
 */
import {
  ALL_MODES,
  MODE_COPY,
  checkTransition,
  daysBetween,
  getModeConfig,
  transitionReasonCopy,
  MODE_CALORIE_RULES,
  modeSetting,
  plannedDeficitForMode,
  validateModeSetting,
  type ModeCalorieRule,
  type ModeCalorieSettings,
  type SettingCheck,
  type Mode,
  type Tier,
  type TransitionReason,
} from "macro-engine-core";
import type { QueryFn } from "@/lib/db";
import { isMissingRelation, warnMissingRelationOnce } from "@/lib/missing-relation";

/** The modes that plan a deficit. */
export const DEFICIT_MODES: readonly Mode[] = ["standard", "aggressive"];

export function isMode(v: unknown): v is Mode {
  return typeof v === "string" && (ALL_MODES as readonly string[]).includes(v);
}

export interface ModeChange {
  mode: Mode;
  /** The user's calendar day the change took effect. */
  effectiveDate: string;
}

export interface ModeState {
  current: Mode;
  /** The day the current mode began, or null when it was set before the log. */
  since: string | null;
  /** Days from `since` to today, or null when `since` is unknown. */
  daysInMode: number | null;
  /** The longest the mode should run (an aggressive cut 84 days, a reverse diet 42), or null. */
  maxDurationDays: number | null;
  /** Days past that limit, 0 inside it, or null when either is unknown. */
  overLimitDays: number | null;
  /** The first day of the current unbroken run of deficit modes, or null when not in one or unknown. */
  deficitPhaseStart: string | null;
}

/**
 * The mode's state on `today`, from the profile's current mode and the log (any order).
 *
 * The log is trusted only while its last entry agrees with the profile: a profile changed some
 * other way makes the start unknown. A run that reaches back to the log's first entry has an unknown
 * start too when the mode before that entry could have been part of the same run.
 */
export function modeState(profileMode: Mode, log: readonly ModeChange[], today: string): ModeState {
  const sorted = [...log].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0));
  const maxDurationDays = getModeConfig(profileMode).maxDurationDays;
  const last = sorted[sorted.length - 1];
  if (!last || last.mode !== profileMode) {
    return { current: profileMode, since: null, daysInMode: null, maxDurationDays, overLimitDays: null, deficitPhaseStart: null };
  }

  // The current mode began at the oldest entry of the trailing run of that same mode. The entry
  // before the first one was some other mode, so a run that reaches the first entry still began there.
  let i = sorted.length - 1;
  while (i > 0 && sorted[i - 1].mode === profileMode) i--;
  const since = sorted[i].effectiveDate;

  // The cut began at the oldest entry of the trailing run of deficit modes. When that run reaches the
  // first entry, the mode before it could have been the other deficit mode, so the start is unknown.
  let deficitPhaseStart: string | null = null;
  if (DEFICIT_MODES.includes(profileMode)) {
    let j = sorted.length - 1;
    while (j > 0 && DEFICIT_MODES.includes(sorted[j - 1].mode)) j--;
    deficitPhaseStart = j > 0 ? sorted[j].effectiveDate : null;
  }

  const daysInMode = daysBetween(since, today);
  return {
    current: profileMode,
    since,
    daysInMode,
    maxDurationDays,
    overLimitDays: maxDurationDays === null ? null : Math.max(0, daysInMode - maxDurationDays),
    deficitPhaseStart,
  };
}

/**
 * The mode in force on `date`: the last logged change on or before it, or the profile's mode when
 * the log has none that early (a mode set before the log, which is the best that is known).
 */
export function modeOn(profileMode: Mode, log: readonly ModeChange[], date: string): Mode {
  let found: Mode | null = null;
  let foundDate = "";
  for (const c of log) {
    if (c.effectiveDate <= date && c.effectiveDate >= foundDate) {
      found = c.mode;
      foundDate = c.effectiveDate;
    }
  }
  return found ?? profileMode;
}

/** The mode in force on `date`, the day its run began, and the mode before that run. */
export interface ModePhase {
  mode: Mode;
  /** The first day of the run of `mode` that holds `date`, or null when it began before the log. */
  since: string | null;
  /** The mode before that run, or null when it is not known. */
  previous: Mode | null;
}

/**
 * The phase on `date`. With no logged change on or before it, the mode is the profile's and its start
 * is unknown. The first logged change is a real switch, so a run that begins there has a known start
 * even though the mode before it is not known.
 */
export function modePhaseOn(profileMode: Mode, log: readonly ModeChange[], date: string): ModePhase {
  const sorted = [...log]
    .filter((c) => c.effectiveDate <= date)
    .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0));
  if (sorted.length === 0) return { mode: profileMode, since: null, previous: null };
  let i = sorted.length - 1;
  const mode = sorted[i].mode;
  while (i > 0 && sorted[i - 1].mode === mode) i--;
  return { mode, since: sorted[i].effectiveDate, previous: i > 0 ? sorted[i - 1].mode : null };
}

/**
 * The user's number for each mode. The standard cut's is `nutrition_profile.daily_deficit`; the
 * others are in `mode_settings`. A number that macro-engine-core would refuse is left out, so the
 * package's default applies to it.
 */
export async function readModeSettings(sql: QueryFn): Promise<ModeCalorieSettings> {
  const rows = await sql`SELECT * FROM nutrition_profile WHERE id = 1`;
  const row = rows[0] ?? {};
  const raw = (typeof row.mode_settings === "string" ? JSON.parse(row.mode_settings) : row.mode_settings) ?? {};
  const settings: ModeCalorieSettings = {};
  for (const mode of ALL_MODES) {
    const v = mode === "standard" ? row.daily_deficit : raw[mode];
    const n = v === null || v === undefined || v === "" ? NaN : Number(v);
    if (validateModeSetting(mode, n).ok) settings[mode] = n;
  }
  return settings;
}

/** Store the user's number for `mode`, after macro-engine-core has accepted it. */
export async function recordModeSetting(sql: QueryFn, mode: Mode, value: number): Promise<SettingCheck> {
  const check = validateModeSetting(mode, value);
  if (!check.ok) return check;
  if (mode === "standard") {
    await sql`UPDATE nutrition_profile SET daily_deficit = ${value}, updated_at = now() WHERE id = 1`;
  } else {
    await sql`
      UPDATE nutrition_profile
      SET mode_settings = coalesce(mode_settings, '{}'::jsonb) || jsonb_build_object(${mode}::text, ${value}::numeric),
          updated_at = now()
      WHERE id = 1
    `;
  }
  return check;
}

/** A body-fat goal, read from the profile. */
export interface BodyFatGoal {
  targetBfPct: number;
  targetDate: string;
}

export interface DayDeficit {
  /** kcal below the day's burn that the mode plans; negative is a surplus. */
  deficit: number;
  /** The user's number (or the package's default) the deficit came from. */
  setting: number;
  /** Where the deficit came from. */
  source: "setting" | "goal" | "reverse";
  /** For a reverse diet, how many weekly steps it has given back, else null. */
  reverseSteps: number | null;
}

/**
 * The deficit a day plans in its mode (macro-engine-core's plannedDeficitForMode).
 *
 * A standard cut with a body-fat goal still ahead plans no more than the goal needs: the goal's
 * deficit when it is the smaller (fc80ae5 kept the user's setting as the ceiling, so a goal can
 * lower a cut and never deepen it), and none once the goal is reached. A passed target date says
 * nothing about the day, so the setting stands. A reverse diet starts from `deficitAtEntry`.
 */
export function dayDeficit(opts: {
  phase: ModePhase;
  settings: ModeCalorieSettings;
  date: string;
  tdee: number;
  deficitAtEntry: number | null;
  goal: { dailyDeficit: number; targetDate: string } | null;
}): DayDeficit {
  const { phase, settings, date } = opts;
  const planned = plannedDeficitForMode({
    mode: phase.mode,
    settings,
    tdee: opts.tdee > 0 ? opts.tdee : 1,
    daysInMode: phase.since === null ? null : daysBetween(phase.since, date),
    deficitAtEntry: opts.deficitAtEntry,
  });
  if (phase.mode === "reverse") {
    return { deficit: planned.deficit, setting: planned.setting, source: "reverse", reverseSteps: planned.reverseSteps };
  }
  if (phase.mode === "standard" && opts.goal && opts.goal.targetDate > date && opts.goal.dailyDeficit < planned.deficit) {
    return { deficit: Math.max(0, opts.goal.dailyDeficit), setting: planned.setting, source: "goal", reverseSteps: null };
  }
  return { deficit: planned.deficit, setting: planned.setting, source: "setting", reverseSteps: null };
}

/**
 * The deficit a reverse diet begins from: the deficit planned on the day before it began, else the
 * number of the mode it followed when that was a cut, else unknown.
 */
export async function deficitBeforeReverse(sql: QueryFn, phase: ModePhase, settings: ModeCalorieSettings): Promise<number | null> {
  if (phase.mode !== "reverse") return null;
  if (phase.since !== null) {
    const rows = await sql`
      SELECT deficit_used FROM nutrition_day
      WHERE date = ${phase.since}::date - 1 AND deficit_used IS NOT NULL
    `;
    const v = rows[0]?.deficit_used;
    if (v !== undefined && v !== null && Number(v) > 0) return Number(v);
  }
  if (phase.previous === "standard" || phase.previous === "aggressive") return modeSetting(phase.previous, settings);
  return null;
}

export interface ModeOption {
  mode: Mode;
  label: string;
  tagline: string;
  description: string;
  rules: readonly string[];
  citations: readonly string[];
  current: boolean;
  /** Whether a switch to this mode is allowed now. */
  allowed: boolean;
  reason: TransitionReason | null;
  /** Why it is not allowed, in words, or null. */
  reasonText: string | null;
  /** The mode to pass through first, when the switch needs a bridge. */
  requiresBridge: Mode | null;
  maxDurationDays: number | null;
  /** The mode's number: what it means, its range, and the value in force. */
  calories: ModeCalorieRule & { value: number };
}

/** Every mode, with the package's words and whether it can be chosen from `current` at this tier. */
export function modeOptions(current: Mode, tier: Tier, bfPct: number, settings: ModeCalorieSettings = {}): ModeOption[] {
  return ALL_MODES.map((mode) => {
    const copy = MODE_COPY[mode];
    const isCurrent = mode === current;
    const t = isCurrent ? { allowed: true, reason: null, requiresBridge: null } : checkTransition(current, mode, tier, bfPct);
    return {
      mode,
      label: copy.label,
      tagline: copy.tagline,
      description: copy.description,
      rules: copy.rules,
      citations: copy.citations,
      current: isCurrent,
      allowed: t.allowed,
      reason: t.reason,
      reasonText: t.reason ? transitionReasonCopy(t.reason) : null,
      requiresBridge: t.requiresBridge,
      maxDurationDays: getModeConfig(mode).maxDurationDays,
      calories: { ...MODE_CALORIE_RULES[mode], value: modeSetting(mode, settings) },
    };
  });
}

/** The profile's mode and the whole log. */
export async function readModes(sql: QueryFn): Promise<{ profileMode: Mode; log: ModeChange[] }> {
  const [profile, log] = await Promise.all([
    sql`SELECT deficit_mode FROM nutrition_profile WHERE id = 1`,
    // Before the log's migration runs there is no log, which reads as no change yet logged.
    sql`SELECT mode, effective_date::text AS effective_date FROM nutrition_mode_log ORDER BY effective_date, id`.catch(
      (err: unknown) => {
        if (!isMissingRelation(err)) throw err;
        warnMissingRelationOnce("diet-mode", err);
        return [];
      },
    ),
  ]);
  const raw = profile[0]?.deficit_mode;
  return {
    profileMode: isMode(raw) ? raw : "standard",
    log: log.filter((r) => isMode(r.mode)).map((r) => ({ mode: r.mode as Mode, effectiveDate: String(r.effective_date) })),
  };
}

/** Set the mode and log the change in one statement, so the two cannot disagree. */
export async function recordModeChange(sql: QueryFn, mode: Mode, effectiveDate: string): Promise<void> {
  await sql`
    WITH logged AS (
      INSERT INTO nutrition_mode_log (mode, effective_date) VALUES (${mode}, ${effectiveDate}::date) RETURNING id
    )
    UPDATE nutrition_profile SET deficit_mode = ${mode}, updated_at = now()
    WHERE id = 1 AND EXISTS (SELECT 1 FROM logged)
  `;
}
