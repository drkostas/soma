-- Every change of diet mode, with the day it took effect (#1289).
--
-- nutrition_profile.deficit_mode holds the current mode, which the plan route reads. The day a
-- phase began (how long an aggressive phase or a reverse diet has run, how long the current cut has
-- lasted) is derived from this log, never stamped into a column, so it cannot disagree with the
-- history. A mode set before this table existed has no row, and its start is unknown rather than
-- guessed.
--
-- effective_date is the user's own calendar day (the device's time zone), not the database's.
CREATE TABLE IF NOT EXISTS nutrition_mode_log (
  id serial PRIMARY KEY,
  mode text NOT NULL CHECK (mode IN ('standard', 'aggressive', 'reverse', 'maintenance', 'bulk', 'injured')),
  effective_date date NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_nutrition_mode_log_date ON nutrition_mode_log (effective_date, id);
