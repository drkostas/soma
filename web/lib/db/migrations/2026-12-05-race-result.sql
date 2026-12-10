-- Race results entered by hand (#1285).
--
-- A race is a maximal effort at a known distance, so the Banister fit uses it as an anchor beside
-- the hard runs it finds in the Garmin activities (banister's mergeRaceAnchors). On a race's day the
-- race takes the place of those runs, because the course distance measures the effort better than
-- the GPS track does.
--
-- The VDOT is NOT stored. It is derived from the distance and the time wherever it is read
-- (banister's vdotFromRace), so a change to the equations can never leave a stale number here.
CREATE TABLE IF NOT EXISTS race_result (
  id serial PRIMARY KEY,
  race_date date NOT NULL,
  distance_m numeric NOT NULL CHECK (distance_m >= 1500 AND distance_m <= 100000),
  time_seconds numeric NOT NULL CHECK (time_seconds > 0),
  name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_race_result_date ON race_result (race_date);
