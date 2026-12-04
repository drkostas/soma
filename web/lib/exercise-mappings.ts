/**
 * The user's own exercise mappings (#1278): which Garmin exercise category each Hevy exercise
 * reaches Garmin as, and the ones that would reach it as Unknown.
 *
 * hevy2garmin resolves a name through the user's mapping first, then its built-in tables
 * (`lookupExercise`), and its web app has a page to edit those mappings. soma keeps them in the
 * same `custom_mappings` table, and reads the exercises from the workouts it already stores
 * rather than calling Hevy for them.
 */
import {
  EXERCISE_CATEGORY_NAMES,
  exerciseCategoryName,
  lookupExercise,
  unmappedExercises,
  type CustomMappings,
  type UnmappedExercise,
  type WorkoutExercises,
} from "hevy2garmin";

/** One exercise from the user's history, with what it reaches Garmin as today. */
export interface ExerciseMappingRow {
  name: string;
  /** How many times it appears across the stored workouts. */
  count: number;
  category: number;
  categoryName: string;
  /** Whether the user's own mapping decides it, rather than the built-in tables. */
  custom: boolean;
}

export interface ExerciseMappingOverview {
  exercises: ExerciseMappingRow[];
  unmapped: UnmappedExercise[];
  /** Mappings saved for names that none of the stored workouts use (yet). */
  otherMappings: Array<{ name: string; category: number; categoryName: string }>;
}

/** Every exercise across the workouts, most used first, with its category and its source. */
export function exerciseMappingOverview(
  workouts: WorkoutExercises[],
  custom: CustomMappings,
): ExerciseMappingOverview {
  const seen = new Map<string, { count: number; templateId: string | null }>();
  for (const w of workouts) {
    const list = Array.isArray(w?.exercises) ? (w.exercises as Array<Record<string, unknown>>) : [];
    for (const e of list) {
      if (!e || typeof e !== "object") continue;
      const name = String((e.title as string) || (e.name as string) || "").trim();
      if (!name) continue;
      const templateId = typeof e.exercise_template_id === "string" ? e.exercise_template_id : null;
      const prev = seen.get(name);
      seen.set(name, { count: (prev?.count ?? 0) + 1, templateId: prev?.templateId ?? templateId });
    }
  }
  const unmapped = unmappedExercises(workouts, custom);
  const exercises: ExerciseMappingRow[] = [];
  for (const [name, { count, templateId }] of seen) {
    const { category } = lookupExercise(name, templateId, custom);
    const isCustom = hasCustomMapping(name, custom, templateId);
    exercises.push({ name, count, category, categoryName: exerciseCategoryName(category), custom: isCustom });
  }
  exercises.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const otherMappings = Object.entries(custom)
    .filter(([name]) => !seen.has(name))
    .map(([name, [category]]) => ({ name, category, categoryName: exerciseCategoryName(category) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { exercises, unmapped, otherMappings };
}

/**
 * Whether the user's mapping is what decides this name. True for a mapping saved under the exact
 * name, and for any mapping that changes what the engine resolves. A mapping saved under another
 * spelling only applies when the built-in tables do not know the name, which is the engine's
 * order (`lookupExercise`), so it is not counted when the tables answer first.
 */
export function hasCustomMapping(name: string, custom: CustomMappings, templateId: string | null = null): boolean {
  if (Object.prototype.hasOwnProperty.call(custom, name)) return true;
  const mine = lookupExercise(name, templateId, custom);
  const tables = lookupExercise(name, templateId);
  return mine.category !== tables.category || mine.subcategory !== tables.subcategory;
}

/** A mapping the Connections page sent, checked for saving. */
export function parseMappingInput(
  body: unknown,
): { name: string; category: number; subcategory: number } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Send hevy_name and category" };
  const b = body as Record<string, unknown>;
  const name = typeof b.hevy_name === "string" ? b.hevy_name.trim() : "";
  if (!name) return { error: "hevy_name is required" };
  if (name.length > 200) return { error: "hevy_name is longer than 200 characters" };
  const category = typeof b.category === "string" ? Number(b.category) : b.category;
  if (typeof category !== "number" || !Number.isInteger(category) || !(category in EXERCISE_CATEGORY_NAMES)) {
    return { error: "category must be one of Garmin's exercise categories" };
  }
  const sub = b.subcategory === undefined || b.subcategory === null || b.subcategory === "" ? 0 : Number(b.subcategory);
  if (!Number.isInteger(sub) || sub < 0 || sub > 65535) return { error: "subcategory must be a whole number from 0" };
  return { name, category, subcategory: sub };
}
