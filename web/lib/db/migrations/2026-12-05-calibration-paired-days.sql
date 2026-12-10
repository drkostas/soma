-- Migration: 2026-12-05-calibration-paired-days (#1284)
-- Description: the number of days the readiness calibration paired a morning reading with a run,
--   written by the readiness-calibration step of the sync and shown on the training graph, so the
--   page says what the weights rest on. Nullable: a row written before the step has none.
-- Apply: psql "$DATABASE_URL" -f web/lib/db/migrations/2026-12-05-calibration-paired-days.sql

ALTER TABLE calibration_state ADD COLUMN IF NOT EXISTS paired_days INT;
