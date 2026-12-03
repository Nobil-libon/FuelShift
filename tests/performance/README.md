# Local navigation and workflow checks

These checks use real disposable local Supabase Auth/PostgREST/PostgreSQL and a copy of the production webpack build. They do not contact production. `prepare-app.mjs` changes the **copy's** URL allowlist so the local backend works in production mode, injects 150 ms per backend fetch, and refuses non-loopback backend requests. Never deploy `tmp/navigation-app`.

Run from the repository root. Use a disposable stack named `local-supabase` at `127.0.0.1:54321`, with migrations M001–M009 installed using the repository's documented local migration procedure. Do not point any step at a linked/remote project. The catalog check expects 21 secured public RPCs. An existing local stack is not reset by these scripts.

```powershell
supabase --workdir tmp/local-supabase status -o json > tmp/navigation-stack-status.json
node tests/performance/setup-accounts.mjs
node tests/performance/setup-fixture.mjs
```

Account setup requires empty application tables and creates three synthetic users and two nozzles. Credentials and sessions stay in ignored `tmp/` files; do not print or publish them or authentication traces. For an already prepared fixture, use `refresh-sessions.mjs` to renew expired sessions and `setup-fixture.mjs` to prepare/reuse a submitted shift. Workflow tests mutate only these local records and leave the next shift open.

Measure the baseline without changing the checkout:

```powershell
node tests/performance/prepare-app.mjs d6f357ba49a6507983b60514cf944b9c4bd3d5bc
node node_modules/next/dist/bin/next build tmp/navigation-app --webpack
$env:FUELSHIFT_AUDIT_PHASE = 'before'
npx playwright test --config tests/performance/playwright.config.ts navigation.spec.ts
```

Then measure current source against the **same** data before running mutation tests:

```powershell
node tests/performance/prepare-app.mjs
node node_modules/next/dist/bin/next build tmp/navigation-app --webpack
$env:FUELSHIFT_AUDIT_PHASE = 'after'
npx playwright test --config tests/performance/playwright.config.ts
node tests/performance/inspect-db.mjs
```

The benchmark takes three fresh browser contexts per transition at 390×844, waits for the source page and prefetches, and times DOM visibility from the captured click event. Assertion polling is not part of the content timing. It verifies the document survives client navigation and loading feedback precedes content within a generous 500 ms controlled-test budget. Counts include requests after clicking until network idle, including newly triggered prefetches. They exclude source-page loading and pre-click prefetches. Skeleton duration is recorded separately from real content.

The suite also checks password login, direct/refresh/back/forward navigation, role boundaries, real RLS/RPC permissions, stale versions, inactive profiles, invalid sessions, own/foreign PDF access, exact financial calculations, return/resubmit/approve, configuration and opening continuity. Test output is isolated under `test-results/navigation`; the offline and mock-feature suites use separate directories. The mock-feature server uses port 54321 too: stop real local Supabase before running `tests/stretch/playwright.stretch.config.ts`.

`summarize.mjs` produces credential-free `docs/NAVIGATION-MEASUREMENTS.json` from the before/after results, stored build totals, local catalog output and npm advisory result. It deliberately records the audit's source commits and date, so update that metadata for a future audit. Browser traces, full timing logs and screenshots remain ignored. `docs/NAVIGATION-AUDIT.md` explains the measurement limitations and the feature additions between snapshots.
