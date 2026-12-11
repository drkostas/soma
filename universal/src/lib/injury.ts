/**
 * The injury card's words (#1344), the app's side of web/components/injury-card.tsx. Both read
 * /api/nutrition/injury, which gives the protein per kg for the injury's type and the supplements
 * its module names, as guidance. The day's targets stay as they are.
 */
import { dayMonth, perKgText } from "./card-words";

export type InjuryType = "default" | "immobilization" | "acl" | "severe" | "tendon" | "concussion" | "bone" | "strain";

export interface InjuryState {
  mode: string;
  active: {
    injury: { id: number; injuryDate: string; type: InjuryType; notes: string | null };
    phase: "acute" | "subacute" | "chronic";
    daysSince: number;
    proteinGPerKg: number;
    proteinG: number | null;
    module: { label: string; supplements: string[]; rationale: string };
  } | null;
}

/** The types in the order the web card lists them. */
export const INJURY_TYPES: InjuryType[] = ["strain", "tendon", "bone", "concussion", "immobilization", "acl", "severe", "default"];

export const TYPE_NAME: Record<InjuryType, string> = {
  strain: "Muscle strain",
  tendon: "Tendon or ligament",
  bone: "Broken bone",
  concussion: "Concussion",
  immobilization: "Immobilised (cast, brace or bed rest)",
  acl: "ACL or knee ligament repair",
  severe: "Severe injury or surgery",
  default: "Another injury",
};

export const PHASE_NAME = {
  acute: "Acute, the first 10 days",
  subacute: "Healing, up to 6 weeks",
  chronic: "Long-term, past 6 weeks",
} as const;

export const INJURY_PROMPT = "You are in the injured mode. Say what the injury is for protein and supplement guidance.";

/** The card shows in the injured diet mode, or while an injury is open. */
export function showInjuryCard(state: InjuryState | null): state is InjuryState {
  return state !== null && (state.mode === "injured" || state.active !== null);
}

type Active = NonNullable<InjuryState["active"]>;

/** "since 4 Dec". */
export function sinceText(a: Active): string {
  return `since ${dayMonth(a.injury.injuryDate)}`;
}

/** "Healing, up to 6 weeks (day 12)". */
export function phaseText(a: Active): string {
  return `${PHASE_NAME[a.phase]} (day ${a.daysSince + 1})`;
}

/** "1.8 g per kg (140 g)". */
export function proteinText(a: Active): string {
  return perKgText(a.proteinGPerKg, a.proteinG);
}

/** The module's three parts: its name, the supplements that help, and why. */
export function moduleParts(a: Active): { label: string; supplements: string; rationale: string } {
  return {
    label: `${a.module.label}. `,
    supplements: a.module.supplements.length > 0 ? `Supplements that help, ${a.module.supplements.join(" and ")}. ` : "",
    rationale: a.module.rationale,
  };
}

/** That this is guidance only, and what the injured mode adds. */
export function floorNote(mode: string): string {
  return mode === "injured"
    ? "Guidance only. The day's targets stay as they are, and the injured mode's energy floor is already in them."
    : "Guidance only. The day's targets stay as they are. The injured diet mode would also raise the energy floor while you heal.";
}
