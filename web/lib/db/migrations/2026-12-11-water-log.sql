-- The water log (#1290): water, coffee and tea a person drank, one row per drink. Alcoholic drinks
-- stay in drink_log, which carries their calories. The caffeine is stored as computed when the drink
-- was logged (macro-engine-core's BEVERAGES), and sodium is what the person added to the drink, such
-- as an electrolyte tablet. A day's effective water is read from both tables together
-- (lib/hydration.ts), so nothing here is a total. Which kinds exist and the largest drink are checked
-- in lib/hydration.ts against the package's list, not repeated here.
CREATE TABLE IF NOT EXISTS water_log (
  id serial PRIMARY KEY,
  date date NOT NULL,
  logged_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  volume_ml integer NOT NULL CHECK (volume_ml > 0),
  caffeine_mg integer NOT NULL DEFAULT 0 CHECK (caffeine_mg >= 0),
  sodium_mg integer NOT NULL DEFAULT 0 CHECK (sodium_mg >= 0)
);
CREATE INDEX IF NOT EXISTS water_log_date_idx ON water_log (date);
