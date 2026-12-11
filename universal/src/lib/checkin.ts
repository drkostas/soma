/**
 * The morning check-in's words (#1344), the app's side of web/components/checkin-card.tsx. Both
 * read /api/nutrition/checkin and write it and /api/nutrition/screening. Four answers from 1 (best)
 * to 7 (worst), how hard the day before's training felt when there was any, and the readiness score
 * against the person's own last 28 check-ins, all scored on the server by macro-engine-core. Once a
 * month the PHQ-2 and SCOFF screening is offered, and it can be skipped. Nothing here changes a
 * target.
 */

export interface CheckinAnswers {
  fatigue: number;
  sleep: number;
  stress: number;
  soreness: number;
}

export interface CheckinDay {
  date: string;
  answers: CheckinAnswers | null;
  score: { total: number; quality: "good" | "moderate" | "poor" } | null;
  alert: { zScore: number; alertLevel: "normal" | "elevated" | "high"; baselineMean: number } | null;
  historyDays: number;
  sleepScore: number | null;
  yesterday: { date: string; minutes: number; rpe: number | null };
  week: { trainingDays: number; rated: number; strain: { total: number; monotony: number; strain: number } | null };
  screening: { due: boolean; lastOfferedOn: string | null; intervalDays: number };
}

export interface ScreeningResult {
  skipped: boolean;
  phq2: { score: number; triggersPhq9: boolean } | null;
  scoff: { score: number; flagged: boolean } | null;
}

export const CHECKIN_ITEMS: { key: keyof CheckinAnswers; name: string; best: string; worst: string }[] = [
  { key: "fatigue", name: "Tiredness", best: "fresh", worst: "exhausted" },
  { key: "sleep", name: "Last night's sleep", best: "great", worst: "very poor" },
  { key: "stress", name: "Stress", best: "calm", worst: "very stressed" },
  { key: "soreness", name: "Muscle soreness", best: "none", worst: "very sore" },
];

export const NEUTRAL_ANSWERS: CheckinAnswers = { fatigue: 4, sleep: 4, stress: 4, soreness: 4 };

const QUALITY = { good: "Good", moderate: "Moderate", poor: "Poor" } as const;

/** The PHQ-2 answers, 0 to 3. */
export const PHQ_CHOICES = ["Not at all", "Several days", "More than half the days", "Nearly every day"];

export const PHQ_QUESTIONS = ["Little interest or pleasure in doing things", "Feeling down, depressed or hopeless"];

export const PHQ_LEAD = "Over the last 2 weeks, how often have you been bothered by these?";

export type ScoffKey = "sickAfterFull" | "worryControl" | "oneStone3mo" | "fatWhenThin" | "foodDominates";

export const SCOFF_QUESTIONS: { key: ScoffKey; q: string }[] = [
  { key: "sickAfterFull", q: "Do you make yourself sick because you feel uncomfortably full?" },
  { key: "worryControl", q: "Do you worry that you have lost control over how much you eat?" },
  { key: "oneStone3mo", q: "Have you lost more than one stone (6.35 kg) in the last 3 months?" },
  { key: "fatWhenThin", q: "Do you believe you are fat when others say you are too thin?" },
  { key: "foodDominates", q: "Would you say that food dominates your life?" },
];

export const SCREENING_DUE_TEXT = "The monthly wellbeing questions are due. They take a minute and can be skipped.";

/** "17 (Moderate)". */
export function scoreText(day: CheckinDay): string | null {
  return day.score ? `${day.score.total} (${QUALITY[day.score.quality]})` : null;
}

/** The score against the person's usual range, or how many check-ins it still needs. */
export function alertText(day: CheckinDay): string {
  if (day.alert && day.historyDays >= 14) {
    return day.alert.alertLevel === "normal"
      ? `Within your usual range (your average is ${day.alert.baselineMean.toFixed(1)}).`
      : `Worse than usual (${day.alert.zScore.toFixed(1)} standard deviations above your average of ${day.alert.baselineMean.toFixed(1)}).`;
  }
  return `It is compared with your usual range after 14 check-ins (${day.historyDays} so far).`;
}

/** The 7 days' training strain, or how many training days have no effort. */
export function strainText(day: CheckinDay): string {
  const w = day.week;
  if (w.trainingDays === 0) return "no training";
  if (w.strain) return `${Math.round(w.strain.strain)} (load ${Math.round(w.strain.total)}, monotony ${w.strain.monotony.toFixed(1)})`;
  return `effort missing for ${w.trainingDays - w.rated} of ${w.trainingDays} training days`;
}

export function effortQuestion(minutes: number): string {
  return `How hard did the ${minutes} minutes of training the day before feel?`;
}

/** The effort shown beside the question: the one being set, the one saved, or none. */
export function effortValueText(draft: number | null, saved: number | null): string {
  const v = draft ?? saved;
  return v === null ? "not given" : String(v);
}

/** What the screening's answers mean, and when the questions come back. */
export function screeningOutcomeText(r: ScreeningResult, intervalDays: number): string {
  if (r.skipped) return `Skipped. The questions come back in ${intervalDays} days.`;
  const notes: string[] = [];
  if (r.phq2?.triggersPhq9) notes.push("Your answers about mood are worth talking over with a doctor.");
  if (r.scoff?.flagged) notes.push("Your answers about eating are worth talking over with a doctor.");
  return `${notes.length ? notes.join(" ") : "Saved. Nothing in the answers needs following up."} The questions come back in ${intervalDays} days.`;
}

export type PhqDraft = [number | null, number | null];
export type ScoffDraft = Record<ScoffKey, boolean | null>;

export const EMPTY_SCOFF: ScoffDraft = { sickAfterFull: null, worryControl: null, oneStone3mo: null, fatWhenThin: null, foodDominates: null };

/** The screening's body once every question has an answer, or null while one is open. */
export function screeningBody(
  phq: PhqDraft,
  scoff: ScoffDraft,
): { little_interest: number; feeling_down: number; scoff: Record<ScoffKey, boolean> } | null {
  if (phq[0] === null || phq[1] === null) return null;
  if (SCOFF_QUESTIONS.some((s) => scoff[s.key] === null)) return null;
  return { little_interest: phq[0], feeling_down: phq[1], scoff: scoff as Record<ScoffKey, boolean> };
}
