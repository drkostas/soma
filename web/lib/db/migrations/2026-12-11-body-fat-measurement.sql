-- Body-fat measurements the person enters (#1291): a tape measure, DEXA, a clinic's scan, calipers.
-- A scale's own body-fat readings are never written here. The newest measurement on or before a day
-- is the anchor for that day's body composition, and the fat-free mass moves with the weight from
-- there by Forbes's rule (lib/body-composition.ts). Which methods exist is macro-engine-core's
-- ALL_METHODS, checked in the library, not repeated here.
CREATE TABLE IF NOT EXISTS body_fat_measurement (
  id serial PRIMARY KEY,
  measured_on date NOT NULL,
  method text NOT NULL,
  body_fat_pct numeric(4,1) NOT NULL CHECK (body_fat_pct > 0 AND body_fat_pct < 70),
  -- The weight the body fat was measured at, the anchor of the Forbes split.
  weight_kg numeric(5,2) NOT NULL CHECK (weight_kg > 0),
  -- The tape's own numbers, kept so the body fat can be worked out again.
  neck_cm numeric(4,1),
  waist_cm numeric(5,1),
  hip_cm numeric(5,1),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS body_fat_measurement_on_idx ON body_fat_measurement (measured_on);
