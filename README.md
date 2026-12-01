# FuelShift

FuelShift is a role-based web application for fuel station shift operations, built on **Next.js (App Router)**, **TypeScript**, and **Supabase (PostgreSQL 17)**.

> **Project Status:** **Milestone 1 (M1) Foundation is complete** on the Supabase production database (`myejcmouwulpsmwvbbcz`). Subsequent application milestones (M2+) remain pending and are not implemented in this repository.

---

## Architecture & Technology Stack

- **Frontend / App Shell:** Next.js `16.4.6` (App Router, Webpack dev/build), React `19.3.1`, TypeScript `6.0.3`, Tailwind CSS v4, Radix UI, React Hook Form, Zod v4.
- **Auth & Data Access:** `@supabase/ssr` and `@supabase/supabase-js` using `supabase.auth.getUser()` paired with the M001 `public.get_my_profile()` RPC (never client-editable `user_metadata`).
- **Database:** PostgreSQL `17.12` (Supabase project `myejcmouwulpsmwvbbcz`).
- **Application Routes (M1 Shell):**
  - `/login` — Email/password sign-in UI (fails closed when public Supabase env config is absent).
  - `/attendant` and `/manager` — Protected role-scoped shell routes guarded independently in server layouts/pages and `src/proxy.ts`.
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

Offline Playwright shell check (uses local Edge with external requests blocked; build first):

```bash
npx playwright test
```

> Local unit/E2E/static checks verify the client/server shell and SQL structure offline; they do not test live Supabase Auth or PostgreSQL RLS execution.

---

## Migration & Deployment Approach

- **Target project:** `myejcmouwulpsmwvbbcz` only.
- **Execution mechanism:** Supabase CLI `3.4.0` (`supabase db push`) targeting the approved Supavisor pooler connection as `current_user = postgres` with `--skip-vault`, ephemeral `PGPASSWORD` in process memory (never committed or logged), no seed files, and no custom roles file.
- **Transaction safety:** M001 contains no embedded `BEGIN`/`COMMIT`, so CLI `3.4.0` submits all 39 statements plus the `supabase_migrations.schema_migrations` version insert in one PostgreSQL extended-query batch.
- **No retroactive edits:** Never modify `20261201000100_m001_foundation.sql` post-deployment; any future schema or policy changes must be authored as reviewed forward migrations (`M002+`).
