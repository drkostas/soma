/**
 * The phase 6 nutrition cards (#1344) say the same words on the phone as on the web.
 *
 * Each card's fixed words (the drink buttons, the injury types and phases, the taper phases, the
 * check-in questions and screening questions, the measurement methods, the notes) live once in a
 * React-free module under lib/, and the web card writes its own copy in its JSX. This reads each web
 * card as text, the way capture-status.drift.test.ts does and for the same reason (importing it would
 * pull the web package into this one's tsc program), and checks that every fixed string the app
 * shows is in it. A failure means one side's words were changed alone.
 *
 * The sentences built around a number are held by each module's own test instead.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { KIND_NAME, NO_TARGET_TEXT, QUICK_DRINKS } from "./hydration";
import { INJURY_PROMPT, INJURY_TYPES, PHASE_NAME, TYPE_NAME } from "./injury";
import { TAPER_PHASE } from "./taper";
import { CHECKIN_ITEMS, PHQ_CHOICES, PHQ_LEAD, PHQ_QUESTIONS, SCOFF_QUESTIONS, SCREENING_DUE_TEXT } from "./checkin";
import { METHODS, METHOD_NAME, NAVY_NOTE } from "./body-fat";
import { FULLY_LOGGED_NOTE, MONTHS_LEAD, WEEK_EMPTY, WINDOWS } from "./reviews";

const here = dirname(fileURLToPath(import.meta.url));

/** The web card's source with JSX's escapes undone and its line breaks folded, as a reader sees it. */
function webText(file: string): string {
  const path = resolve(here, "../../../web/components", file);
  if (!existsSync(path)) throw new Error(`${path} is missing, so the app's words cannot be compared with it`);
  return readFileSync(path, "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");
}

const CARDS: { file: string; words: string[] }[] = [
  {
    file: "hydration-card.tsx",
    words: [NO_TARGET_TEXT, ...QUICK_DRINKS.map((q) => q.label), ...Object.values(KIND_NAME)],
  },
  {
    file: "injury-card.tsx",
    words: [INJURY_PROMPT, ...INJURY_TYPES, ...Object.values(TYPE_NAME), ...Object.values(PHASE_NAME)],
  },
  {
    file: "taper-card.tsx",
    words: Object.values(TAPER_PHASE).flatMap((p) => [p.name, p.what]),
  },
  {
    file: "checkin-card.tsx",
    words: [
      PHQ_LEAD,
      SCREENING_DUE_TEXT,
      ...PHQ_CHOICES,
      ...PHQ_QUESTIONS,
      ...CHECKIN_ITEMS.flatMap((i) => [i.key, i.name, i.best, i.worst]),
      ...SCOFF_QUESTIONS.flatMap((s) => [s.key, s.q]),
    ],
  },
  {
    file: "body-fat-card.tsx",
    words: [NAVY_NOTE, ...METHODS, ...Object.values(METHOD_NAME)],
  },
  {
    file: "reviews-card.tsx",
    words: [FULLY_LOGGED_NOTE, MONTHS_LEAD, WEEK_EMPTY, `[${WINDOWS.join(", ")}]`],
  },
];

describe.each(CARDS)("the app's words for $file", ({ file, words }) => {
  it("are each in the web card", () => {
    const web = webText(file);
    const missing = words.filter((w) => !web.includes(w));
    expect(missing).toEqual([]);
  });
});

describe("the check", () => {
  it("would catch a word changed on one side only", () => {
    // The near miss: one letter changed in a real sentence of the web card.
    const web = webText("taper-card.tsx");
    expect(web.includes(TAPER_PHASE.recovery.what)).toBe(true);
    expect(web.includes(TAPER_PHASE.recovery.what.replace("Refill", "Refil"))).toBe(false);
  });
});
