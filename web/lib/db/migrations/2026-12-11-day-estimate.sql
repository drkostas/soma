-- A person's own estimate of what they ate on a day they did not log (#1293).
--
-- macro-engine-core's `reconcile` uses it for that day in place of the intake it would otherwise
-- spread from the weight change, and marks the day "estimated". It is never a logged day: it adds
-- nothing to the meal log, the protein or the macros, and the streak and the reviews do not count it.
CREATE TABLE IF NOT EXISTS day_estimate (
  date date PRIMARY KEY,
  kcal integer NOT NULL CHECK (kcal >= 0 AND kcal <= 15000),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
