#!/usr/bin/env bash
# Replace the public demo's database with one that build.mts filled and check.mts accepted.
#
#   DATABASE_URL=<the finished database> DEMO_DATABASE_URL=<the demo's direct address> \
#     DEMO_SITE=https://<the demo> demo/publish.sh
#
# The whole schema is replaced, so the demo always has exactly the tables of lib/db/schema.sql. It is
# one transaction: a visitor sees the old data or the new data, and a failure leaves the old data.
# Then it tells the site to forget its stored answers, which are hours old by design.
# It refuses any database that is not the demo, because it drops everything in the target.
set -euo pipefail
: "${DATABASE_URL:?the finished database}" "${DEMO_DATABASE_URL:?the address of the database of the demo}" "${DEMO_SITE:?the address of the site of the demo}"

host=$(node -p 'new URL(process.env.DEMO_DATABASE_URL).hostname')
case "$host" in
  *-pooler.*) echo "::error::Use the direct address of the demo's database, not the pooled one."; exit 1 ;;
  *.neon.tech) ;;
  *) echo "::error::The demo's database is on Neon, and this address is not."; exit 1 ;;
esac
# A real soma database holds workouts with Hevy's own ids. The demo's have none, or start with demo-.
real=$(psql "$DEMO_DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "
  SELECT CASE WHEN to_regclass('public.hevy_raw_data') IS NULL THEN 0
    ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.hevy_raw_data WHERE hevy_id NOT LIKE ''demo-%''', false, true, '')))[1]::text::int END")
if [ "$real" != 0 ]; then
  echo "::error::The target holds $real workouts that the demo did not make, so it is not the demo. Nothing was changed."
  exit 1
fi

# Left as the comment of the schema. Knowing it proves to the site that a call comes from this publish.
id=$(openssl rand -hex 32)
[ -z "${GITHUB_ACTIONS:-}" ] || echo "::add-mask::$id"

dump=$(mktemp)
trap 'rm -f "$dump"' EXIT
pg_dump "$DATABASE_URL" --no-owner --no-privileges --no-comments --no-publications --no-subscriptions > "$dump"
{
  echo "SET lock_timeout = '60s'; SET client_min_messages = warning;"
  echo "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC;"
  cat "$dump"
  echo "COMMENT ON SCHEMA public IS 'published $id';"
} | psql "$DEMO_DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -q -o /dev/null

# Read both back instead of trusting the exit code.
count="SELECT count(*) || ' tables, ' || (SELECT count(*) FROM public.garmin_raw_data) || ' readings, newest ' || (SELECT max(date) FROM public.daily_health_summary) FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace"
built=$(psql "$DATABASE_URL" -Atc "$count")
live=$(psql "$DEMO_DATABASE_URL" -Atc "$count")
echo "built     $built"
echo "published $live"
[ "$built" = "$live" ] || { echo "::error::The demo does not hold what was built."; exit 1; }

# The site may still be deploying the version that this data belongs to, so a refusal is asked again
# for ten minutes.
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -A soma-demo-data -H 'content-type: application/json' \
    -d "{\"published\":\"$id\"}" "$DEMO_SITE/api/demo/refresh") || code=none
  if [ "$code" = 200 ]; then echo "The site dropped its stored answers."; exit 0; fi
  sleep 20
done
echo "::error::The data is published, but the site still answers $code to /api/demo/refresh, so it shows older days for some hours."
exit 1
