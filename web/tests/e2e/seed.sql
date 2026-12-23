-- The one row the pull request check loads into its empty database (#1365).
--
-- Without a nutrition profile /nutrition shows the first-time setup form instead of the page, so the
-- suite would test the form. Every number here is invented. Nothing else is seeded, so every page
-- still has to render with no readings.
INSERT INTO nutrition_profile
  (id, weight_kg, height_cm, age, sex, activity_level, goal, target_calories, target_protein,
   target_carbs, target_fat, target_fiber, estimated_bf_pct, estimated_ffm_kg, target_bf_pct,
   tdee_estimate, tdee_confidence, daily_deficit)
VALUES
  (1, 70, 175, 35, 'male', 'moderate', 'cut', 2000, 150, 200, 60, 30, 20, 56, 15, 2400, 'low', 400);
