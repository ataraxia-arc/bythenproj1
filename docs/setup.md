# Reproduce and deploy By Then

Start with [the local setup](../README.md#run-locally). Node 24 runs the TypeScript modules imported by the migration scripts directly. Use a clean shell for tests. The application reads server process variables. The [environment template](../.env.example) documents names only.

## Check a clean build

```bash
unset CENTAUR_API_KEY CENTAUR_ALLOW_PUBLIC_LIVE CENTAUR_QUOTA_DATABASE_URL DATABASE_URL
npm ci
npm test
npm run typecheck
npm run lint
npm run build
npm run preview
```

Open http://127.0.0.1:4173 and inspect Data status. This disconnected build should refuse retrieval. Stop preview before continuing.

## Initialize PostgreSQL

For a disposable Unix development database with PostgreSQL 17 binaries on PATH, run these commands in Bash. The server accepts connections only on a private Unix socket. Never use this trust configuration on a network.

```bash
export PGROOT="$(mktemp -d)"
initdb -D "$PGROOT/data" -A trust --no-locale -E UTF8
pg_ctl -D "$PGROOT/data" -l "$PGROOT/server.log" -o "-k $PGROOT -h '' -p 55439" start
export CENTAUR_QUOTA_DATABASE_URL="$(node -p "'postgres://localhost:55439/postgres?host='+encodeURIComponent(process.env.PGROOT)")"
npm run db:migrate
npm run db:verify
QA_DATABASE_URL="$CENTAUR_QUOTA_DATABASE_URL" node scripts/qa/independent.mjs
npm run build
pg_ctl -D "$PGROOT/data" -m fast stop
unset CENTAUR_QUOTA_DATABASE_URL
```

The first migration creates the quota table and the second adds lease ownership. A transaction lock and ledger serialize upgrades. The proof uses two distinct PostgreSQL connections with isolated buckets. It races for an exclusive lease and the last global slot, checks visitor denial, verifies release ownership and removes temporary buckets. A successful release marker remains. The independent SQL test compares 720 synthetic cases without contacting Centaur.

## Deploy your own Vercel project

Use a dedicated managed PostgreSQL database with verified TLS, migration privileges and at least two concurrent backends. The dedicated quota URL takes precedence over the optional DATABASE_URL fallback. Never prefix secrets with VITE_. Keep production and preview stores separate. A review may reserve up to 48 calls per rolling hour globally and 12 per hashed visitor bucket, with one global investigation lease.

Run from the project root. Choose a **new** Vercel project with the TanStack Start preset and Node 24. Enter the two secret values at the interactive prompts. Keep the public switch unset.

```bash
npx vercel login
npx vercel link
npx vercel env add CENTAUR_API_KEY production --sensitive
npx vercel env add CENTAUR_QUOTA_DATABASE_URL production --sensitive
npx vercel deploy --prod
```

The [Vercel configuration](../vercel.json) installs locked production dependencies. Nitro builds the function. The build runs the migrations and two-connection proof against the hosted database. A configured database failure stops the release. Confirm the production domain shows the expected release, **Production**, **Configured**, **Connected**, **Passed** and **Off**. A local result cannot substitute for this check.

Only after this passes, enter **1** at the following variable prompt and redeploy.

```bash
npx vercel env add CENTAUR_ALLOW_PUBLIC_LIVE production --sensitive
npx vercel deploy --prod
```

Confirm **Passed** and **On**. Run one investigation and inspect the applied range, finished assets and unresolved records. Confirm exclusions update locally. To suspend reads, set the switch to 0 in Vercel and redeploy.

## Release provenance

The original Vercel release was built from application revision `ae37ac5ec433`. The public release uses checkpoint `586fb6d`, which added the [production report](../PRODUCTION_VERIFICATION_REPORT.md). The runtime code, migrations, Vite configuration and public assets were retained. The public package omits old sandbox tooling and its development dependencies. Its lockfile was regenerated. A new Git build reports its own commit prefix.
