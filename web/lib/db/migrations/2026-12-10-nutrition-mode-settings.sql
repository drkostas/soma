-- Each diet mode's own number (#1289): a cut's daily deficit, a reverse diet's weekly step back, an
-- offset from TDEE for maintenance and injured, and a lean bulk's daily surplus. The ranges and
-- defaults are macro-engine-core's MODE_CALORIE_RULES, and a number is checked against them before
-- it is written.
--
-- The standard cut's number keeps its home in nutrition_profile.daily_deficit, so each number has
-- one place. This column holds the other five, keyed by mode. A mode missing from it uses the
-- package's default.
ALTER TABLE nutrition_profile ADD COLUMN IF NOT EXISTS mode_settings jsonb NOT NULL DEFAULT '{}'::jsonb;
