# FuelShift — Final Release Readiness & Production Deployment Package

- **Date:** 2026-12-02
- **Repository:** `C:\Users\nobil\FuelShift` (`https://github.com/Nobil-libon/FuelShift`, `main`)
- **Latest Code & QA Commit:** `cca6620` (preceded by M1B `d30fee1`, M7B `687c89b`, M7 `684d5f7`/`5597f47`)
- **Production Database Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) has NOT been modified. Only `M001` exists remotely; `M002`–`M008` remain unapplied locally/repo-only pending explicit rollout authorization.**

---

## 1. Release Readiness Verdict

**GO FOR AUTHORIZED PRODUCTION ROLLOUT WINDOW — PRODUCTION DEPLOYMENT NOT YET EXECUTED OR VERIFIED.**

All local/pre-production quality, security, concurrency, and UI gates have passed after final edits:
- **Static & Build Gates:** `7/7` migration AST/hash validators, `eslint src tests`, `next typegen && tsc --noEmit`, clean production `next build --webpack`, `.next/static` chunk scan (`44` JS files, `0` leaked local URLs or server secrets).
- **Automated Unit & Simulation Suite:** `31/31` unit/contract/simulation tests passed (`0` skipped).
- **Live Disposable PostgreSQL `17.12` + PostgREST + Auth (`tmp/local-supabase`):** Sequential `M001`–`M008` execution, PostgreSQL catalog/ACL verification (`8/8` forced-RLS tables, `45/45` routines owned by `fuelshift_rpc_owner`, exact `20`-RPC + `2`-helper `authenticated` grant matrix), M1B acceptance (`15/15`), and `34/34` QA cases ([M7-QA-34-CASE-TRACEABILITY.md](file:///C:/Users/nobil/FuelShift/M7-QA-34-CASE-TRACEABILITY.md)).
- **Browser E2E:** Real `360x800` Playwright attendant & manager workflows (`17/17` screens `scrollWidth === 360`, `0` console/page errors, [QA-SPRINT-EXECUTION-REPORT.md](file:///C:/Users/nobil/FuelShift/QA-SPRINT-EXECUTION-REPORT.md)) plus offline fail-closed shell test (`tests/e2e/offline-shell.spec.ts`).

Production deployment verification itself stays explicitly **UNVERIFIED / PENDING** until an authorized rollout window applies `M002`–`M008`, deploys the application, and passes post-deployment production smoke tests.

---

## 2. Git Diff, Commit History & Remote Sync Audit

- **Recent Verified History (`origin/main` = `HEAD`, `0` ahead / `0` behind prior to this release-doc commit):**
  - `cca6620` — `Complete Final QA Sprint (T01-T34) and fix 360px nozzle table overflow`
  - `d30fee1` — `docs(m1b): add M1B JWT/auth, RPC matrix, RLS, and live execution reports`
  - `58f1e04` / `ea2fb33` — `M003`–`M007` `COALESCE`/`pg_catalog.int8` SQL runtime fixes + SHA256 baselines
  - `687c89b` / `202b3f8` — `M008` scoped `fuelshift_rpc_owner` role-switch fix + local catalog proof
  - `32f177b` / `8003ccb` / `bfa25da` — lowercase `'public'` role literal assertion fixes
  - `319f19f` / `684d5f7` / `5597f47` — M008 grant preparation, Phase 8 reactivation gate, M7 security audit
- **Diff Scope (`5597f47..cca6620`):** `35` tracked files (`+1176 / -82` lines): strictly migration fixes (`M002`–`M008`), migration validators, unit tests, guarded dev-only local QA config gate (`config.ts`, disabled in `NODE_ENV === "production"`), `aria-label` accessibility/`360px` overflow fix, and QA/security reports. Pre-existing untracked local notes (`AGENTS.md`, `GITHUB-PUBLICATION-REPORT.md`, `M1-CONTINUATION.txt`, `M1-PREFLIGHT.txt`, `M1-READ-ONLY-CONTINUATION.md`) are outside the tracked release artifact.

---

## 3. Verified Migration Execution Order & SHA256 Hashes (`M001`–`M008`)

Execute strictly in filename order via Supabase CLI `v3.4.0` (`postgres` super/creator session; each file runs as a single implicit transaction):

| Order | Migration File | Statements | Bytes | Verified SHA256 | Production Status |
| :---: | :--- | :---: | :---: | :--- | :--- |
| 1 | `20261201000100_m001_foundation.sql` | 39 | 8,830 | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | **Already applied (M1)** |
| 2 | `20261201000200_m002_config_and_audit.sql` | 99 | 45,382 | `72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610` | Pending deployment |
| 3 | `20261201000300_m003_shift_domain.sql` | 66 | 26,912 | `845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52` | Pending deployment |
| 4 | `20261201000400_m004_shift_opening_and_reads.sql` | 33 | 19,400 | `8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9` | Pending deployment |
| 5 | `20261201000500_m005_shift_draft_reconciliation.sql` | 27 | 40,374 | `86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9` | Pending deployment |
| 6 | `20261201000600_m006_manager_review_approval.sql` | 30 | 31,557 | `B1559AAB45571465A479A88ABD24460319774C041A808798E96B7AE66080EA0F` | Pending deployment |
| 7 | `20261201000700_m007_dashboard_nozzles_history_reads.sql` | 15 | 13,628 | `142C3BD2FE86F820CE0026812BF78A341B1D22538548FD638BA419B3F1FB26CB` | Pending deployment |
| 8 | `20261201000800_m008_authenticated_rpc_grants.sql` | 74 | 22,716 | `06F035A6D2405523E08245D0F1B19002D45C3360C57D67E4FB130322B4BB7F6B` | Pending deployment |

---

## 4. Production Environment, Auth, JWT & App Configuration Requirements

- **Application Hosting Environment Variables (Secret-Free):**
  - `NEXT_PUBLIC_SUPABASE_URL` = `https://myejcmouwulpsmwvbbcz.supabase.co` (enforced by `PROJECT_URL` check in [config.ts](file:///C:/Users/nobil/FuelShift/src/lib/supabase/config.ts))
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = production publishable key (`sb_publishable_*` prefix required; never use legacy/secret/`service_role` keys)
  - `NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA` = **unset** (and code-blocked whenever `NODE_ENV === "production"`)
  - `NODE_ENV` = `production`; Node `22.x` or `24.x`
  - **Prohibited in App Runtime:** `SUPABASE_SERVICE_ROLE_KEY`, database connection strings, and `PGPASSWORD` must never be added to Next.js build or runtime environment variables.
- **Supabase Auth, URL, Redirect & JWT Settings (`myejcmouwulpsmwvbbcz`):**
  - **Site URL & Redirects:** Set Auth **Site URL** strictly to the HTTPS production origin (no wildcard URLs). All logins use `signInWithPassword` + Server Action `redirect(...)`; no OAuth/callback routes exist.
  - **Invite-Only Provisioning:** Disable public email self-signup in Supabase Auth settings so unprofiled users cannot self-register.
  - **JWT & Role Trust:** Access tokens carry UUID `sub` (`request.jwt.claim.sub`); authorization reads `public.profiles` via `private.active_role()` and `public.get_my_profile()`, ignoring `user_metadata`.
  - **PostgREST Exposed Schemas:** Keep `public` exposed and ensure `private` schema stays unexposed (`406 PGRST106`).
  - **Transport & Caching:** Serve strictly over HTTPS; `src/proxy.ts` enforces `Cache-Control: private, no-store, max-age=0` on `/`, `/login`, `/unauthorized`, `/attendant/:path*`, and `/manager/:path*`.

---

## 5. Database Backup & Rollback Procedures

- **Pre-Migration Backup:** Before running `M002`–`M008`, verify a current Supabase PITR/snapshot checkpoint AND capture a logical dump of schemas `public`, `private`, and `auth` (sanitized securely outside repo). Confirm production `supabase_migrations.schema_migrations` currently contains only `20261201000100`.
- **Automatic In-Migration Rollback:** Each file executes atomically via the Supabase CLI pipeline transaction with built-in `DO $$` precondition and post-assertion blocks. Any assertion or DDL failure rolls back that migration cleanly without partial schema or ACL drift.
- **Post-Commit Rollback Policy:**
  - **Never** delete rows from `supabase_migrations.schema_migrations` or drop security triggers (`guard_profile_mutation`, `guard_nozzles_mutation`, `guard_append_only`) manually on live data.
  - **Before user traffic:** Restore the pre-migration snapshot/PITR point cleanly back to M001 state if needed.
  - **After user traffic starts:** Roll back Next.js deployment independently if a UI issue arises; resolve any database defect solely via an audited forward corrective migration (`M009+`).

---

## 6. Production Migration Execution Checklist (Awaiting Authorization)

1. Obtain explicit operator approval for the maintenance window on `myejcmouwulpsmwvbbcz`.
2. Confirm clean backup/PITR checkpoint and read-only pre-check (`M001` only in `schema_migrations`, `supabase.cmd --version` = `3.4.0`).
3. Verify SHA256 hashes of local `supabase/migrations/20261201000100..000800*.sql` match Section 3 above.
4. Set `$env:PGPASSWORD` transiently in the authorized operator shell only (never persisted to disk or code) and run:
   ```powershell
   try {
     supabase.cmd db push --remote=postgresql://postgres.myejcmouwulpsmwvbbcz@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres --skip-vault
   } finally {
     Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
   }
   ```
5. Immediately run read-only catalog verification: confirm `20261201000100`..`20261201000800` applied, `8/8` forced-RLS tables, `45/45` routines owned by `fuelshift_rpc_owner` (`search_path=""`), Option A `pg_auth_members` intact, `20` public RPCs + `2` RLS helpers granted to `authenticated` only, and `0` grants to `public`/`anon`/`service_role`.
6. Bootstrap at least **two** production `MANAGER` accounts and initial `ATTENDANT` accounts via Admin Auth + `public.profiles` + `PROFILE_PROVISIONED` audit entries (`actor_kind = 'ADMIN'`, non-empty `operator_ref`), and configure initial threshold and nozzles through the Manager UI.

---

## 7. Post-Deployment Smoke-Test Checklist (Live Production App)

1. Unauthenticated browser request to `/`, `/attendant`, `/manager` redirects cleanly to `/login` with `Cache-Control: private, no-store, max-age=0`; invalid password shows fail-closed login error.
2. Manager login lands on `/manager`, loads `Settings` and `Active Nozzles`, confirms `406` on direct `/rest/v1/mutation_requests` (`Accept-Profile: private`), and sees `/unauthorized` on `/attendant/*`.
3. Attendant login lands on `/attendant`, sees `/unauthorized` on `/manager/*`, verifies `360px` mobile view renders with zero horizontal overflow (`scrollWidth <= innerWidth`), and confirms sign-out invalidates protected navigation/refresh.
4. Execute one audited initial calibration/smoke shift (or first operational shift) verifying `open_shift` -> `preview_meter_sales` -> `preview_reconciliation` -> `save_shift_draft` -> `submit_shift` -> manager `return_shift` / `approve_shift`, reload persistence, and `Manager Audit Log` event trail.

---

## 8. Remaining Operational Risks

- **Live Production Runtime Unexecuted:** Until `M002`–`M008` run on `myejcmouwulpsmwvbbcz` and production Auth/env keys are wired to the live HTTPS host, production runtime remains unverified (only `M001` is live).
- **Single-Manager Lockout (`T34`):** Because `guard_profile_mutation()` prohibits profile deletions and role changes, an accidental deactivation of the sole manager stalls pending approvals until an admin provisions/reactivates a backup manager cleanly (`T34` drill mitigated risk).
- **Self-Signup Exposure if Auth Misconfigured:** Supabase Auth public signup must remain disabled so external actors cannot create orphaned `auth.users` rows.
- **Unresolved Shift Configuration Lock (`T18`/`T24`):** Managers cannot deactivate/modify nozzles while an unresolved shift exists (`SHIFT_EXISTS`), and nozzle identity/initial reading lock permanently once used (`BASELINE_LOCKED`).
- **Low Operational SQL Hygiene:** M002 config RPCs do not map `serialization_failure`/`deadlock_detected` into `RETRYABLE` JSONB, and `save_shift_draft` does not pre-check signed 32-bit `version` exhaustion (safe fail-closed abort).
