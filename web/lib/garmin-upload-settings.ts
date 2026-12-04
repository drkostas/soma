/**
 * What else shapes a Hevy workout on its way to Garmin, beside the watch choice in gym-watch.ts
 * (#1278): how long its sets and rests are assumed to last, whether its photos go up too, and the
 * user's own exercise mappings.
 *
 * The timing and the photo switch live on the Hevy-to-Garmin sync rule (`destinations.garmin`),
 * beside `watch_strategy` and `grace_minutes`, under the same keys hevy2garmin's own web app keeps
 * them (`set_timing.working_set_seconds` and the rest, `photos`). The mappings are the
 * `custom_mappings` table both apps share.
 */
// Types only from hevy2garmin: the Connections page's client component reads SET_TIMING_FIELDS from
// this file, and a value import would put the whole engine (pg, fs) in the browser bundle (#1279).
import type { CustomMappings, SetTiming } from "hevy2garmin";
import type { QueryFn } from "./db";

/** The stored name of each timing field, the engine's name for it, and the values it accepts. */
export const SET_TIMING_FIELDS = [
  { key: "working_set_seconds", engine: "workingSetS", min: 1, label: "Working set" },
  { key: "warmup_set_seconds", engine: "warmupSetS", min: 1, label: "Warm-up set" },
  { key: "rest_between_sets_seconds", engine: "restSetsS", min: 0, label: "Rest between sets" },
  { key: "rest_between_exercises_seconds", engine: "restExercisesS", min: 0, label: "Rest between exercises" },
] as const satisfies ReadonlyArray<{ key: string; engine: keyof SetTiming; min: number; label: string }>;

export const MAX_TIMING_SECONDS = 3600;

export type StoredSetTiming = Partial<Record<(typeof SET_TIMING_FIELDS)[number]["key"], number>>;

function isTimingValue(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= MAX_TIMING_SECONDS;
}

/**
 * The saved timing in the engine's names, only the fields that were saved and are valid. An empty
 * object leaves the engine on its own defaults (40 s a set, 25 s a warm-up, 75 s between sets,
 * 120 s between exercises), which is what every upload used before this setting existed.
 */
export function readSetTiming(value: unknown): Partial<SetTiming> {
  const out: Partial<SetTiming> = {};
  if (!value || typeof value !== "object") return out;
  const v = value as Record<string, unknown>;
  for (const f of SET_TIMING_FIELDS) {
    if (isTimingValue(v[f.key], f.min)) out[f.engine] = v[f.key] as number;
  }
  return out;
}

/**
 * A timing the Connections page sent, checked for saving: whole seconds, a set at least 1 s and a
 * rest at least 0 s, none over an hour. Blank fields are dropped, so saving an empty form returns
 * to the defaults. Answers the reason when a value is out of range.
 */
export function parseSetTimingInput(value: unknown): { timing: StoredSetTiming } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "set_timing must be an object" };
  const v = value as Record<string, unknown>;
  const timing: StoredSetTiming = {};
  for (const f of SET_TIMING_FIELDS) {
    const raw = v[f.key];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = typeof raw === "string" ? Number(raw) : raw;
    if (!isTimingValue(n, f.min)) {
      return { error: `${f.label} must be a whole number of seconds from ${f.min} to ${MAX_TIMING_SECONDS}` };
    }
    timing[f.key] = n;
  }
  return { timing };
}

/** Photos go up unless the rule says `photos: false`, as in hevy2garmin, where they are on by default. */
export function readPhotosSetting(value: unknown): boolean {
  return value !== false;
}

/**
 * The user's exercise mappings, keyed by the Hevy name. A database that cannot answer gives none,
 * so an upload goes ahead on the built-in tables rather than failing over a lookup.
 */
export async function loadCustomMappings(sql: QueryFn): Promise<CustomMappings> {
  const rows = await sql`SELECT hevy_name, category, subcategory FROM custom_mappings`.catch(() => []);
  const out: CustomMappings = {};
  for (const r of rows) {
    const name = typeof r.hevy_name === "string" ? r.hevy_name : "";
    const category = Number(r.category);
    if (!name || !Number.isInteger(category)) continue;
    out[name] = [category, Number(r.subcategory) || 0];
  }
  return out;
}

let mediaTable: Promise<void> | null = null;
/**
 * The record of which Hevy photos are on which Garmin activity, created on first use like
 * activity_routes. Memoised per process. A failure is forgotten so the next run tries again, and
 * the photo step then finds no record and uploads nothing.
 */
export function ensureSyncedMediaTable(sql: QueryFn): Promise<void> {
  if (!mediaTable) {
    mediaTable = sql`
      CREATE TABLE IF NOT EXISTS synced_media (
        hevy_id TEXT NOT NULL,
        media_url TEXT NOT NULL,
        garmin_activity_id TEXT,
        uploaded_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (hevy_id, media_url)
      )`
      .then(() => undefined)
      .catch(() => {
        mediaTable = null;
      });
  }
  return mediaTable;
}
