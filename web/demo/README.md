# The data of the public demo

The [demo](https://soma-demo.gkos.dev) shows an invented athlete. Nothing in it is anybody's data.

- `athlete.ts` says what the athlete does on a day. Every value is a fixed function of the date, so a build on the next day adds that day and leaves the earlier ones as they were.
- `garmin.ts` writes a day in the shape Garmin Connect returns it, and `food.ts` holds the foods and meals.
- `build.mts` fills an empty database, then runs soma's own calculations over it.
- `check.mts` fails when a table is empty without a reason, or when the newest day is not the current one.
- `publish.sh` replaces the demo's database with the finished one.

`.github/workflows/demo-data.yml` does all of it every day and after a release. A pull request builds and checks the data and opens the nine pages on it (`.github/workflows/web-e2e.yml`), and publishes nothing.

The site keeps its answers for hours, so `publish.sh` ends by asking `POST /api/demo/refresh` to drop them. The publish leaves a random id as the comment of the schema, and the site accepts only that id. When the publish is over, `web-e2e.yml` opens every page of the live demo.

To look at it on your own machine:

```bash
createdb soma_demo && psql soma_demo -q -f lib/db/schema.sql
export DATABASE_URL=postgres://localhost/soma_demo
npx tsx demo/build.mts && npx tsx demo/check.mts
DEMO_MODE=true npm run dev
```

A new table needs a line in `build.mts`, or a reason in `check.mts`.
