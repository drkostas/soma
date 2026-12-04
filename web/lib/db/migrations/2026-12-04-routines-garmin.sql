-- Hevy routines on Garmin as planned workouts (#1280).
--
-- synced_routines records each routine soma sent, its Garmin workout id, where it stands
-- (success, schedule_pending or missing_on_garmin) and the hash of the workout it sent, so an
-- unchanged routine is not sent again. routine_schedules records each day a routine is booked on,
-- with Garmin's id for the entry when Garmin gave one.
--
-- The app also creates both on first use (lib/hevy-routines-garmin.ts), so this file is for a
-- database whose role may not create tables.
CREATE TABLE IF NOT EXISTS synced_routines (
    hevy_routine_id text PRIMARY KEY,
    garmin_workout_id text,
    title text,
    status text,
    content_hash text,
    synced_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS routine_schedules (
    id bigserial PRIMARY KEY,
    hevy_routine_id text NOT NULL,
    schedule_id text,
    scheduled_date text NOT NULL,
    created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS routine_schedules_routine_idx ON routine_schedules (hevy_routine_id);
