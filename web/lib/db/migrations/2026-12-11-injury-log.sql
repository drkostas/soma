-- Injuries (#1290), one row each. An injury is active until recovered_on is set, and logging a new
-- one marks the open one recovered. The phase (acute, subacute, chronic) is derived from the dates
-- on each read and never stored. Which types exist is macro-engine-core's ALL_INJURY_TYPES, checked
-- in lib/injury.ts, not repeated here.
CREATE TABLE IF NOT EXISTS injury_log (
  id serial PRIMARY KEY,
  injury_date date NOT NULL,
  type text NOT NULL,
  notes text,
  recovered_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (recovered_on IS NULL OR recovered_on >= injury_date)
);
CREATE INDEX IF NOT EXISTS injury_log_open_idx ON injury_log (injury_date) WHERE recovered_on IS NULL;
