/**
 * Check a finished demo database before it is published: every table is filled or has a reason to be
 * empty, the newest day is the day it was built for, and the pages that need several tables at once
 * have what they need.
 *
 *   DATABASE_URL=postgres://localhost/demo npx tsx demo/check.mts [YYYY-MM-DD]
 *
 * A pull request that adds a table fails here until the demo fills it or says below why not. Before
 * this check 42 tables were missing from the demo and nothing reported it.
 */
import { getDb } from "../lib/db";
import { trainingEngagement } from "../lib/engagement";

const ACCOUNT = "holds what a connected account or a signed-in device sends, and the demo has none";
const DEMO_REFUSES = "is written only by an action the demo refuses";
const EMPTY: Record<string, string> = {
  analytics_weight_trend: "is read by no page",
  app_cache: "is a cache that the app fills itself",
  backfill_progress: ACCOUNT,
  capture_media: DEMO_REFUSES,
  custom_mappings: DEMO_REFUSES,
  day_estimate: "is for a day without a food log, and every day of the demo has one",
  garmin_profile_raw: ACCOUNT,
  garmin_workouts: ACCOUNT,
  hr_cache: "is a cache that the app fills itself",
  ingredient_proposals: DEMO_REFUSES,
  injury_log: "is for an injury, and the athlete of the demo has none",
  meal_capture: DEMO_REFUSES,
  notification_preferences: ACCOUNT,
  platform_credentials: ACCOUNT,
  playlist_preferences: ACCOUNT,
  playlist_sessions: ACCOUNT,
  pump_up_songs: ACCOUNT,
  push_subscriptions: ACCOUNT,
  routine_schedules: ACCOUNT,
  screening_log: "holds answers about mental health, which the demo does not invent",
  spotify_artist_genres: ACCOUNT,
  spotify_track_features: ACCOUNT,
  strava_bridge_uploads: ACCOUNT,
  strava_photo_uploads: ACCOUNT,
  strava_raw_data: ACCOUNT,
  strava_share_asset: ACCOUNT,
  strava_web_session: ACCOUNT,
  sync_rules: ACCOUNT,
  synced_routines: ACCOUNT,
  synced_workouts: ACCOUNT,
  tdee_history: "is read by no page, and nothing writes it",
  track_exclude_counts: ACCOUNT,
  usda_foods: "is read only by the ingredient search, which the demo refuses",
  user_blacklist: ACCOUNT,
  user_foods: DEMO_REFUSES,
  workout_plans: DEMO_REFUSES,
};

const today = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const sql = getDb();
const problems: string[] = [];
const expect = (ok: boolean, problem: string) => { if (!ok) problems.push(problem); };

const tables = (await sql`
  SELECT c.relname AS name, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text::int AS rows
  FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY 1`) as Array<{ name: string; rows: number }>;
expect(tables.length > 50, `only ${tables.length} tables were found, so this is not a soma database`);
for (const { name, rows } of tables) {
  const reason = EMPTY[name];
  if (rows === 0 && !reason) problems.push(`${name} is empty. Fill it in demo/build.mts, or add it to EMPTY in demo/check.mts with the reason.`);
  if (rows > 0 && reason) problems.push(`${name} holds ${rows} rows, but demo/check.mts lists it as empty.`);
}
for (const name of Object.keys(EMPTY)) expect(tables.some((t) => t.name === name), `demo/check.mts lists ${name}, which is not a table any more`);
console.log(tables.filter((t) => t.rows > 0).map((t) => `${t.name} ${t.rows}`).join(", "));

const [newest] = await sql`
  SELECT (SELECT max(date) FROM daily_health_summary)::text AS health, (SELECT max(date) FROM sleep_detail)::text AS sleep,
         (SELECT max(date) FROM daily_readiness WHERE composite_score IS NOT NULL)::text AS readiness, (SELECT max(date) FROM fitness_trajectory WHERE vdot_adjusted > 0)::text AS fitness,
         (SELECT max(date) FROM meal_log)::text AS meals, (SELECT max(date) FROM nutrition_day)::text AS food_day`;
for (const [what, day] of Object.entries(newest)) expect(day === today, `the newest ${what} day is ${day}, not ${today}`);

// The load ends at the last training day, and the athlete also rests, so on a rest day it is older than the others.
const [load] = await sql`SELECT max(date)::text AS newest, (SELECT max(activity_date) FROM training_load)::text AS trained, ${today}::date - max(date) AS age FROM pmc_daily`;
expect(load.newest !== null && load.newest === load.trained, `the load ends on ${load.newest}, but the last training day is ${load.trained}`);
expect(Number(load.age) >= 0 && Number(load.age) <= 2, `the newest load day is ${load.newest}, which is too far from ${today}`);

const [open] = await sql`SELECT count(*)::int AS n FROM nutrition_day WHERE date < ${today}::date AND status <> 'closed'`;
expect(open.n === 0, `${open.n} past days of the food log are not closed`);

const [plan] = await sql`SELECT id, plan_name, status, race_date::text AS race_date FROM training_plan WHERE status = 'active'`;
expect(plan !== undefined, "there is no active training plan");
if (plan) {
  const days = await sql`SELECT day_date::text AS day_date, run_type, completed FROM training_plan_day WHERE plan_id = ${plan.id}`;
  const state = trainingEngagement(
    { planName: plan.plan_name, status: plan.status, raceDate: plan.race_date },
    days as unknown as Parameters<typeof trainingEngagement>[1], today);
  expect(state.planLive, `soma does not count the training plan as live: ${state.basis}`);
}

// Every activity and workout is one that demo/athlete.ts made. publish.sh uses the same mark.
const [foreign] = await sql`SELECT count(*)::int AS n FROM hevy_raw_data WHERE hevy_id IS NULL OR hevy_id NOT LIKE 'demo-%'`;
expect(foreign.n === 0, `${foreign.n} workouts were not made by the demo`);

if (problems.length) {
  for (const p of problems) console.error(`::error::${p}`);
  process.exit(1);
}
console.log(`[demo] ${tables.length} tables checked for ${today}`);
process.exit(0);
