-- The nutrition milestones reached, one row each (#1292). macro-engine-core's MILESTONES says what
-- each one asks (a first logged meal, a 7-day deficit streak, 5 kg lost and the rest); this table
-- only remembers that soma saw it reached, so the milestone push is sent once.
--
-- achieved_on is the user's own calendar day it was first seen reached. The first run after this
-- table exists finds milestones that were reached long before, and records them with no date,
-- because the day they were reached is unknown and is not guessed.
CREATE TABLE IF NOT EXISTS nutrition_milestone (
  milestone_id text PRIMARY KEY,
  achieved_on date,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
