-- The Hevy version a Hevy-to-Garmin ledger row was written for (#1279).
--
-- The workout's `updated_at` as Hevy gave it when soma sent it to Garmin, named the watch
-- recording, or the user marked it as on Garmin. A later `updated_at` means the workout was edited
-- in Hevy after that, and the Hevy to Garmin card offers to send it again into the same activity.
-- Rows from before this column have none and are never called edited.
--
-- The app also adds the column on first use (lib/sync-log-version.ts), so this file is for a
-- database whose role may not alter the table.
ALTER TABLE activity_sync_log ADD COLUMN IF NOT EXISTS source_version text;
