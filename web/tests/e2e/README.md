# Playwright end-to-end checks

`npx playwright test` from `web/` runs the specs in this directory against
`BASE_URL`, which defaults to the public demo (`https://soma-demo.gkos.dev`).

## The pull request check runs a local build

On a pull request the `web-e2e` workflow builds `web/` in demo mode, creates the tables from
`lib/db/schema.sql` in a Postgres that lives in the job, and sets `E2E_LOCAL_PORT`. With that
variable set, Playwright starts `next start` on that port of 127.0.0.1, waits until it answers,
runs the specs against it and stops it (`playwright.config.ts`). The check then tests the pull
request's own code, and no request reaches the public demo.

The database has every table and two rows (`seed.sql`), an invented nutrition profile, because
without a profile `/nutrition` is the setup form, and an invented Spotify account, because without one
`/playlist` is the first steps. `playlist.spec.ts` answers the requests of that page with invented runs
and songs, and the job keeps its pictures as `playlist-pages`. It looks at the plan only where
`E2E_SPOTIFY` is set, since the public demo has no account. There are no readings, so every page must render
its empty state. The specs tagged `@live-data` judge
readings, so this job leaves them out. A second job, `demo`, fills its database with the data of the
demo (`web/demo/README.md`), builds on it and runs every spec. It keeps the pictures of the nine pages
with the run as `demo-pages`.

The same run on your machine, against an empty database of your own:

```bash
export DATABASE_URL=postgresql://localhost/soma_e2e DEMO_MODE=true NEXT_PUBLIC_IS_DEMO=true
export AUTH_SECRET=e2e-local-only AUTH_TRUST_HOST=true
psql "$DATABASE_URL" -f lib/db/schema.sql -f tests/e2e/seed.sql
npm run build
E2E_LOCAL_PORT=3458 npm run e2e:desktop -- --grep-invert @live-data
```

The live demo is still checked on every push to main that touches `web/`, after the demo serves that
commit, and once a day.

## Where to point it

| Target | `BASE_URL` | Database | Use |
|---|---|---|---|
| Verification server | `http://127.0.0.1:3457` | `verify_soma`, a snapshot of the live database | any run that clicks around, logs meals, or otherwise writes |
| Dev server | `http://127.0.0.1:3456` | `soma`, the live database | hands-on development only |
| Live host or demo | the public address | production | the post-merge check, and nothing else |

The verification server is the launchd job `dev.gkos.soma.web`. Its plist sets
`DATABASE_URL` to `verify_soma` in the job environment, which Next's env loading
does not override with `web/.env.local`, so the same working tree serves the live
database on 3456 and the snapshot on 3457.

The 3457 job runs with `SOMA_DEV_SESSION=1`, so pages render there without a GitHub
session. The flag only works for loopback hosts in non-production builds; Vercel and the
live host on 3456 never see it.

Refresh the snapshot with `scripts/verify-db-refresh.sh` (about 40 seconds for
the current database). It drops and recreates only `verify_soma`, restores from a
fresh dump of `soma`, runs `ANALYZE`, and fails loudly if the table or row counts
differ from the source.

```bash
scripts/verify-db-refresh.sh
cd web && BASE_URL=http://127.0.0.1:3457 npx playwright test
```
