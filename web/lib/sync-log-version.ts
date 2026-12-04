/**
 * The Hevy version a ledger row was written for (#1279).
 *
 * `activity_sync_log.source_version` holds the workout's `updated_at` as Hevy gave it when soma
 * sent the workout to Garmin, named the watch recording, or the user marked it as on Garmin. A
 * later `updated_at` means the workout was edited in Hevy after that, and the queue shows it as
 * edited. Rows written before the column existed have no version and are never called edited.
 * Their write time is no stand-in for one: Hevy rewrote `updated_at` on most older workouts at
 * once, so it would call nearly all of them edited.
 *
 * The column is added on first use, as `synced_media` is created, so a database made from an
 * older `schema.sql` gets it without running a migration. Where the role may not alter the table
 * and the column is missing, rows are written without the version rather than not at all.
 */
import type { QueryFn } from "./db";

let column: Promise<boolean> | null = null;

/** Whether the ledger has the column, adding it when it can. Memoised per process; a miss is retried. */
export function sourceVersionColumn(sql: QueryFn): Promise<boolean> {
  if (!column) {
    column = (async () => {
      const found = await sql`
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'activity_sync_log'
          AND column_name = 'source_version'
        LIMIT 1`;
      if (found.length) return true;
      await sql`ALTER TABLE activity_sync_log ADD COLUMN IF NOT EXISTS source_version TEXT`;
      return true;
    })().catch(() => {
      column = null;
      return false;
    });
  }
  return column;
}

/** Forget what was learned about the column (tests). */
export function resetSourceVersionColumn(): void {
  column = null;
}

/** The workout's version as Hevy wrote it (`updated_at`), or null when it has none. */
export function hevyVersion(workout: unknown): string | null {
  const v = (workout as { updated_at?: unknown } | null | undefined)?.updated_at;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
