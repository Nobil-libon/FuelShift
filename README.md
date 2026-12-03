# FuelShift

FuelShift is a role-based web application for fuel station shift operations, built on **Next.js (App Router)**, **TypeScript**, and **Supabase (PostgreSQL 17)**.

> **Project Status:** Core M1–M8 workflows are complete, with forward migration `M009` adding manager daily summaries across shifts, product sales charting (`PETROL` vs `DIESEL`), and server-side multi-page shift PDF exports. (`M009` must be pushed to production during an authorized migration window before deploying updated UI.)

---

## Architecture & Technology Stack

- **Frontend / App Shell:** Next.js `16.4.6` (App Router, Webpack dev/build), React `19.3.1`, TypeScript `6.0.3`, Tailwind CSS v4, Radix UI, React Hook Form, Zod v4, `pdf-lib`.
- **Auth & Data Access:** `@supabase/ssr` and `@supabase/supabase-js` using `supabase.auth.getUser()` paired with `public.get_my_profile()` and `SECURITY DEFINER` RPCs owned by `fuelshift_rpc_owner` (never client-editable `user_metadata`).
- **Database:** PostgreSQL `17.12` (Supabase project `myejcmouwulpsmwvbbcz`).
- **Application Routes:**
  - `/login` — Email/password sign-in UI (fails closed when public Supabase env config is absent).
  - `/attendant`, `/attendant/open`, `/attendant/shift`, `/attendant/history`, `/attendant/history/[id]` — Attendant shift operations, history, and own-shift PDF export.
  - `/manager`, `/manager/reviews`, `/manager/reviews/[id]`, `/manager/config`, `/manager/history`, `/manager/audit` — Manager dashboard (Daily Summary + Sales by Product chart in `Asia/Kolkata`), pending approvals, station config, shift history, audit trail, and shift PDF export.
  - `/api/shifts/[id]/pdf` — Authenticated server-only A4 PDF export endpoint backed by `get_shift_detail` and `get_shift_audit`.
  - `/` — Resolves to the verified active profile's home route (`/attendant` or `/manager`), or redirects unauthenticated/inactive sessions to `/login`.

---

## M1 Foundation Security Design (`M001`)

Migration: `supabase/migrations/20261201000100_m001_foundation.sql`
SHA256: `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`

- **Least-Privilege Function Ownership (`fuelshift_rpc_owner`):**
  - Created with `NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`.
  - Enforces the approved Option A membership invariant: exactly one incoming membership (`postgres` granted by `supabase_admin` with `ADMIN=true`, `SET=false`, `INHERIT=false`) and zero outgoing memberships.
  - Owns `private.active_role()`, `private.guard_profile_mutation()`, and `public.get_my_profile()` after creator grants and trigger creation complete, while `public.profiles`, `public.role`, and `private` remain owned by `postgres`.
- **Auth Dependency Removal:**
  - Because `postgres` on hosted Supabase lacks `WITH GRANT OPTION` on `auth` schema `USAGE` and `auth.uid()` `EXECUTE`, M001 avoids `auth.uid()` and instead reads trusted PostgREST transaction-local JWT settings (`pg_catalog.current_setting('request.jwt.claim.sub', true)` with JSONB fallback to `request.jwt.claims ->> 'sub'`), failing closed on missing or malformed claims.
- **Row-Level Security & Immutability:**
  - `public.profiles` enforces `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
  - Direct table writes (`INSERT`, `UPDATE`, `DELETE`) are revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`; only `SELECT` is granted to `authenticated` and `fuelshift_rpc_owner`.
  - `profiles_authenticated_read` restricts visibility to active callers (`private.active_role() IS NOT NULL`) reading their own profile or (for active `MANAGER` users) staff profiles.
  - `guard_profile_mutation` (`BEFORE UPDATE OR DELETE`) prohibits all profile deletions and blocks mutations to `id`, `role`, and `created_at`; `public.profiles(id)` references `auth.users(id) ON DELETE RESTRICT`.
- **Hardened Search Paths & Default ACLs:**
  - Both `SECURITY DEFINER` functions (`private.active_role()`, `public.get_my_profile()`) and the `SECURITY INVOKER` trigger function pin `SET search_path = ''` with schema-qualified object/catalog references.
  - Seven `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` statements restrict future global functions and `public`/`private` tables, sequences, and functions.

---

## Current Verification Status & Known Limitations

### M1 Production Foundation
- **Production migration applied:** `20261201000100_m001_foundation.sql` was executed via Supabase CLI `3.4.0` on `myejcmouwulpsmwvbbcz` (`supabase_migrations.schema_migrations` records version `20261201000100`, `39` statements).
- **Structural security verification passed:** Read-only production catalog checks confirmed `fuelshift_rpc_owner` flags, Option A membership, `public.profiles` schema/constraints/triggers, `ENABLE` + `FORCE ROW LEVEL SECURITY`, policies, ACLs, empty `search_path`, and hardened default ACLs ([M001-POST-EXECUTION-VERIFICATION.md](./M001-POST-EXECUTION-VERIFICATION.md)).
- **Real-user JWT / RLS acceptance:** **UNVERIFIED** — live authenticated end-to-end JWT session behavior has not yet been executed against the production database.

### M1B Authenticated Security Acceptance Testing
- **Status:** **BLOCKED** before creating any temporary test accounts or profiles ([M1B-AUTHENTICATED-SECURITY-ACCEPTANCE-REPORT.md](./M1B-AUTHENTICATED-SECURITY-ACCEPTANCE-REPORT.md)).
- **Production impact:** **Zero production mutations** (`0` `auth.users` rows, `0` `public.profiles` rows, and unchanged M001 security controls).
- **Blocker cause:** Cleanup of temporary test rows is blocked by `guard_profile_mutation` (`BEFORE DELETE` unconditionally raises `'profile deletion is prohibited'`, even for `postgres`) paired with `ON DELETE RESTRICT` on `public.profiles(id) -> auth.users(id)`, while non-superuser `postgres` cannot set `session_replication_role = 'replica'`. Safe testing requires either a disposable staging/branch database or explicit authorization for temporary trigger disable/re-enable during cleanup.

---

## Stretch Features & Reporting

- **Daily Summary Across Shifts (`/manager`):** Powered by `public.get_manager_daily_summary(text)` (`M009`), grouping shifts by `opened_at` in `Asia/Kolkata` (`00:00–23:59 IST`). Separately displays all-status shift counts (`Approved`, `Submitted`, `Returned`, `Open`) while aggregating Petrol/Diesel litres & INR, Cash/UPI/Card collections, total collections, and net discrepancy strictly across `APPROVED` shifts.
- **Sales by Product Chart (`/manager`):** Responsive inline SVG bar visualization synchronized to the Daily Summary date filter without extra charting dependencies, with Sales (INR) / Volume (Litres) toggle, keyboard/touch tooltips, actual totals summary, loading skeleton, and empty/error states.
- **Individual Shift PDF Export (`/api/shifts/[id]/pdf`):** Multi-page A4 report generated server-side via `pdf-lib` from persisted shift readings (using historical `price_snapshot`), Petrol/Diesel totals, Cash/UPI/Card collections, discrepancy/threshold/flagged outcome, review remark, and audit timeline with repeated column headers across page breaks. Role and ownership are enforced by `get_shift_detail` and `get_shift_audit`.

---

## Local Setup & Validation

Use Node `22 LTS` or `24 LTS`:

```bash
npm ci
cp .env.example .env.local
# Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local (never add secret/service-role keys)
```

Run local quality and migration checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Offline M001 statement-splitting and ownership-order check (requires the ignored Supabase CLI `v3.4.0` source checkout in `tmp/cli/source` as documented in [docs/M001-RUNNER-EVIDENCE.md](./docs/M001-RUNNER-EVIDENCE.md)):

```bash
node scripts/check-m001-runner.mjs
```

Offline & Stretch Playwright E2E checks (uses local Edge with loopback servers; build first for default shell check):

```bash
npx playwright test
npx playwright test -c tests/stretch/playwright.stretch.config.ts
```

> Local unit/E2E/static checks verify the client/server shell, SQL structure, PDF rendering, and mock-backed browser flows offline; live Supabase PostgreSQL execution of `M009` requires Docker locally or an authorized Supabase rollout.

---

## Migration & Deployment Approach

- **Target project:** `myejcmouwulpsmwvbbcz` only.
- **Pending Forward Migration:** `supabase/migrations/20261203000900_m009_daily_summary.sql` adds `idx_shifts_opened_at_desc` and `public.get_manager_daily_summary(text)` owned by `fuelshift_rpc_owner`. Apply `M009` via `supabase db push` (transient `PGPASSWORD` in memory, never committed) prior to promoting the application UI.
- **No retroactive edits:** Never modify applied `M001`–`M008` migrations post-deployment; any future schema or policy changes must be authored as reviewed forward migrations (`M010+`).
