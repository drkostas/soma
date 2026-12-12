-- The picture and description soma posts with each activity it forwards to Strava.
--
-- The bridge runs on a GitHub-hosted runner, which can reach the database but not the host that
-- draws the pictures. So the sync, which runs beside that host, draws each picture and writes it
-- here, and the bridge reads it from here. A host that is down then costs a delay, never a photo.
CREATE TABLE IF NOT EXISTS strava_share_asset (
  garmin_activity_id bigint PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('workout', 'activity')),
  image bytea,
  image_note text,
  description text,
  rendered_at timestamptz NOT NULL DEFAULT now()
);

-- Whether the forwarded activity got its photo, so a missing one can be found and posted later.
-- NULL means the activity was forwarded before this was recorded, which is unknown, not missing.
ALTER TABLE strava_bridge_uploads ADD COLUMN IF NOT EXISTS photo_ok boolean;
ALTER TABLE strava_bridge_uploads ADD COLUMN IF NOT EXISTS photo_note text;
ALTER TABLE strava_bridge_uploads ADD COLUMN IF NOT EXISTS finalized_at timestamptz;
