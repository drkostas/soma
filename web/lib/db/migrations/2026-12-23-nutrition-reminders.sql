-- The reminders to weigh in, log a meal and close the day (#1376), as macro-engine-core's list of
-- { id, time, enabled }. The settings page writes them and the phone app schedules them on the phone.
-- An empty list is every reminder at its default time and off.
ALTER TABLE nutrition_profile ADD COLUMN IF NOT EXISTS reminders jsonb NOT NULL DEFAULT '[]'::jsonb;
