# Navigation audit baseline — 2026-12-02

Recorded before application changes on `performance/navigation-audit`.

## Source and deployment

- Local starting commit: `d6f357ba49a6507983b60514cf944b9c4bd3d5bc`.
- Remote main: `61421bed2dfe1b3bc7a2e065a9c878abf479739d`; only README differs.
- GitHub reports successful Vercel deployment DY5jZ5LE1h75cPDwhNb896NWxi7y for remote main. The exact commit behind the production alias is **not independently verified**.
- Pre-existing untracked reports, account-confirmation script and AGENTS.md were present. No existing work removed.

## Repository understanding

Next 16.4.6 / React 19.3.1 App Router; protected role layouts and independently guarded pages/actions; no global providers. Supabase SSR refresh in proxy, verified `getUser` plus database profile in the data-access layer. `React.cache` deduplicates that profile within a render only. Data fetches explicitly use no-store. UI writes use authenticated Server Actions and secured RPCs.

All 11 protected pages inspected: attendant dashboard/open/current/history/detail; manager dashboard/reviews/detail/config/history/audit. Root/login/unauthorized, layouts, client workspaces, RPC wrappers, DTO validation and migrations M001–M008 reviewed. Dashboard and open/config independent reads already run in parallel. Review queue batches profile lookup (no per-row network N+1). Keyset pagination and relevant shift/nozzle/audit indexes exist. No external fonts/images, charts or broad context providers. Static financial UI and client forms share small helpers; no evidence justifying broad component rewrites or dependency removal.

## Measurements

Production, unauthenticated only: three login loads had TTFB 615/69/410 ms and FCP 2920/416/688 ms; 9 browser requests each. Nine protected entry URLs returned 307 to login with private/no-store headers (324–1002 ms). Authenticated production timings and database query plans: **NOT MEASURED**; no production credentials used.

Authenticated baseline uses a disposable copy of the production webpack build, real local Supabase Auth/PostgREST/PostgreSQL, two nozzles, three users and one submitted shift. Only the copy's configuration allowlist permits local production-mode testing; the shipped guard remains intact. Copied Supabase fetch functions reject non-loopback targets, add 150 ms per call and log paths/timings only. Three fresh browser contexts per transition, Edge at 390×844, loaded source page and settled prefetches before clicking. Content timing is click to visible destination heading (and audit content for review detail), sampled with Playwright assertions; it is not a Web Vitals metric. Raw evidence initially stored in ignored `tmp/navigation-before.json`.

| Destination | Median content (ms) | Browser requests after click | Backend requests after click |
|---|---:|---:|---:|
| Attendant dashboard | 849 | 4 | 4 |
| Open shift page | 856 | 2 | 5 |
| Current shift | 1361 | 5 | 5 |
| Attendant history | 872 | 3 | 4 |
| Manager dashboard | 857 | 4 | 5 |
| Review queue | 1355 | 2 | 5 |
| Review details | 1394 | 5–6 | 7–8 |
| Configuration | 855 | 3 | 5 |
| Manager history | 864 | 3 | 4 |
| Audit | 862 | 2 | 4 |
| Attendant history detail | 1360 | 3–4 | 6–7 |

No transition exposed a loading state. Every transition retained the same document (client navigation), fit the mobile viewport and produced no page errors. Counts include post-click prefetches; detail pages trigger additional proxy-only auth calls for newly visible links. Aggregate production `.next/static/**/*.js`: 44 files, 1,452,690 raw bytes / 452,124 gzip bytes; this is all chunks, **not** one page's download size.

## Diagnosed causes and planned scope

1. Missing loading boundaries makes users wait through server/auth/RPC work without feedback.
2. Manager detail loads detail → audit → profile display serially; audit and profile display can overlap after detail authorization succeeds.
3. Attendant history detail waits for detail then audit, although both RPCs independently enforce ownership.
4. Login calls `getUser` after `signInWithPassword` already returned a server-verified user. The provider implementation performs a live token request and validates the returned session/user; reuse that response, retaining database profile and destination authorization.
5. Every navigation waits for proxy and page auth. Preserve these security checks; no cross-request auth/data cache. Current-shift audit depends on the shift ID and queue profile lookup depends on returned IDs, so those dependencies remain.

## Baseline checks

- `npm run lint`, `npm run typecheck`, `npm test`: passed, 35 unit tests.
- `npm run build`: passed after sandbox filesystem denial was resolved with authorized execution.
- `npx playwright test`: 1 passed; first sandbox run could not complete and was stopped.
- Seven migration validation scripts covering M001–M008: passed; local migration copies match root byte-for-byte.
- Local Node is 26.13.1; repository declares Node 22/24 and `.nvmrc` 24. Recheck on the supported deployment runtime before release.

No production records, migrations, RLS or schema were modified. Local-only test provisioning and migration startup are separate from production. Existing reports are historical evidence, not new test results.
