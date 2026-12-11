-- The morning check-in (#1291). Three tables of answers, and nothing derived: the readiness score,
-- its alert against the person's own last 28 check-ins, the week's training strain, the sleep score
-- and whether the screening is due are computed from these on each read (lib/checkin.ts).
--
-- morning_checkin: the four 1-to-7 answers of a morning (1 is best), one row per day.
CREATE TABLE IF NOT EXISTS morning_checkin (
  date date PRIMARY KEY,
  fatigue smallint NOT NULL CHECK (fatigue BETWEEN 1 AND 7),
  sleep smallint NOT NULL CHECK (sleep BETWEEN 1 AND 7),
  stress smallint NOT NULL CHECK (stress BETWEEN 1 AND 7),
  soreness smallint NOT NULL CHECK (soreness BETWEEN 1 AND 7),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
-- training_effort: how hard a day's training felt, 0 to 10, given on the next morning's check-in.
-- The minutes are read from Garmin on each read, not stored, so a late sync is still counted.
CREATE TABLE IF NOT EXISTS training_effort (
  date date PRIMARY KEY,
  rpe smallint NOT NULL CHECK (rpe BETWEEN 0 AND 10),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
-- screening_log: each time the PHQ-2 and SCOFF screening was offered, answered or skipped.
CREATE TABLE IF NOT EXISTS screening_log (
  id serial PRIMARY KEY,
  offered_on date NOT NULL,
  skipped boolean NOT NULL,
  phq2_little_interest smallint CHECK (phq2_little_interest BETWEEN 0 AND 3),
  phq2_feeling_down smallint CHECK (phq2_feeling_down BETWEEN 0 AND 3),
  scoff jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (skipped OR (phq2_little_interest IS NOT NULL AND phq2_feeling_down IS NOT NULL AND scoff IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS screening_log_offered_idx ON screening_log (offered_on);
