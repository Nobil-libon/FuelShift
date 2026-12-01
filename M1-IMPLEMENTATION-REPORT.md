# M1 implementation report — 1 December 2026 (Asia/Calcutta)

**Status: local foundation implemented and reviewed; hosted M1 acceptance remains blocked/unverified. M001 NOT EXECUTED.**

Workspace: `C:\Users\nobil\FuelShift`. Sole project: `myejcmouwulpsmwvbbcz`, `https://myejcmouwulpsmwvbbcz.supabase.co`. The local linked-ref file matches. No current hosted catalog was queried. Prior reports contain historical remote observations, not fresh evidence.

Authority: the 50-page v1.1 PDF (text extracted locally; relevant sections 4, 5.2, 6, 8, 10, 12.1, and the M1 handover reviewed), subject to the user's six approved decisions and this task's stricter no-mutation/no-deployment scope. Existing reports were inspected and preserved as historical artifacts. Their pending-Option-A/zero-membership statements are superseded by this report and the user's approval.

## 1. Files created or modified

Modified existing file: `supabase/migrations/20261201000100_m001_foundation.sql` only. Existing PDF, prior reports, and Supabase link metadata were not overwritten. No application or Git repository existed at task start; no applicable ancestor/workspace AGENTS.md was found. The shell was written directly rather than running a generator over the existing workspace.

Created application/configuration files:

- `.gitignore`, `.env.example`, `.nvmrc`, `README.md`, `package.json`, `package-lock.json`.
- `tsconfig.json`, `next-env.d.ts`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `components.json`, `playwright.config.ts`.
- `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/app/error.tsx`.
- `src/app/(auth)/login/page.tsx`.
- `src/app/(protected)/layout.tsx`.
- `src/app/(protected)/attendant/layout.tsx`, `src/app/(protected)/attendant/page.tsx`.
- `src/app/(protected)/manager/layout.tsx`, `src/app/(protected)/manager/page.tsx`.
- `src/features/auth/actions.ts`, `src/features/auth/login-form.tsx`.
- `src/lib/auth/profile.ts`, `src/lib/auth/session.ts`.
- `src/lib/supabase/config.ts`, `src/lib/supabase/client.ts`, `src/lib/supabase/server.ts`.
- `src/lib/utils.ts`, `src/components/ui/button.tsx`, `src/proxy.ts`.
- `tests/unit/auth.test.ts`, `tests/e2e/offline-shell.spec.ts`, `scripts/check-m001-runner.mjs`.
- `docs/M001-RUNNER-EVIDENCE.md`, `M1-IMPLEMENTATION-REPORT.md`.

Local generated/ignored artifacts: `node_modules/`, `.next/`, `tsconfig.tsbuildinfo`, `test-results/`, and `tmp/` (PDF text, exact CLI release checkout, temporary Node/parser tooling, dependency-tree evidence and browser screenshot). These are not application source. The temporary CLI checkout is its own upstream Git checkout; FuelShift itself was not initialized or committed. No config.toml, seed, business migration, or local credentials file was created.

## 2. Revised M001 security review

The migration contains 41 top-level statements, no embedded BEGIN/COMMIT, no transaction opt-out and no business tables/RPCs. It remains non-idempotent, asserts `current_user = 'postgres'`, and aborts if foundation objects already exist. No assertion was bypassed.

The final membership assertion requires both a total incoming membership count of **one** and existence of this exact row:

| Granted role | Member | Grantor | ADMIN | SET | INHERIT |
| --- | --- | --- | --- | --- | --- |
| fuelshift_rpc_owner | postgres | supabase_admin | true | false | false |

An absent row, extra row, different member/grantor, or any changed option fails. This excludes anon, authenticated, authenticator, service_role, and every ordinary application role. The separate inverse-membership check also rejects fuelshift_rpc_owner being made a member of another role. The temporary self-grant/revoke now explicitly use `GRANTED BY postgres`, leaving only the approved platform grant. The automatic grant is documented by [Supabase](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922); its actual resulting row is not yet observed here.

All seven required role flags are created and checked: NOLOGIN, NOINHERIT, NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION. CREATE on public/private is temporary, revoked, then checked using effective `has_schema_privilege`. Inherited/PUBLIC CREATE would also cause failure. ADMIN TRUE remains trusted infrastructure authority: postgres can later grant membership; this is not an immutable boundary against the administrator. Future approved migrations and catalog reviews must preserve the exception narrowly.

Concrete additional defect corrected: the original file transferred function ownership before issuing authenticated EXECUTE grants and before creating the profile trigger. Non-superuser postgres does not inherit the function owner's privileges through the temporary INHERIT FALSE grant. PostgreSQL's [grantor selection](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/adt/acl.c#L5057) searches inheritable privileges; [CREATE TRIGGER](https://www.postgresql.org/docs/17/sql-createtrigger.html) also requires function EXECUTE. All three ownership transfers now occur after grants and trigger creation, while the creator can perform those steps. No extra permanent privilege, role switch, or weaker owner is introduced.

Preserved unchanged in substance:

- Exact enum `ATTENDANT`, `MANAGER`; profile UUID/FK with ON DELETE RESTRICT, trimmed 1–100 character name, role, active flag, server timestamp.
- ENABLE and FORCE RLS. Dedicated-owner SELECT policy stays nonrecursive; authenticated reads require an active caller and self-or-manager visibility. Missing/inactive callers fail closed.
- Seven default-ACL protections: global PUBLIC function EXECUTE revoke, public/private table/sequence/function revocations. No storage or supabase_admin default changes. Explicit object revocations from PUBLIC/anon/authenticated/service_role remain, followed by narrow grants.
- No application INSERT/UPDATE/DELETE/TRUNCATE profile privileges. The invoker trigger rejects deletion and changes to id/role/created_at. No provisioning/self-edit RPC exists. User metadata is never an authority.
- All three functions end owned by fuelshift_rpc_owner; profiles/private remain separately owned by the migration administrator. Owner has profile SELECT only, not writes.

Definer review: `private.active_role()` and `public.get_my_profile()` both use `SECURITY DEFINER SET search_path = ''`. Relations/types and called functions are qualified (`public.profiles`, `public.role`, `auth.uid`, `pg_catalog.jsonb_build_object`). Neither accepts an actor identifier, performs dynamic SQL, or switches roles. The trigger is SECURITY INVOKER with the same empty path and uses OLD/NEW/TG_OP. Function bodies, envelopes, and final intended execution grants are preserved. These are source checks; catalog ownership, actual ACLs, trigger execution and RLS outcomes remain untested.

Revised migration SHA-256: `9F1AE23E464CCE0DA258B40DAEB9B24A1A72AF0F1222CFD5C397CF9A4F8EDE4B`.

## 3. Migration runner feasibility findings

See [release-source evidence](docs/M001-RUNNER-EVIDENCE.md) for source links and line-level trace. Reviewed exact CLI 3.4.0 commit `ac6b3b6b68d76e1a70d5f9b0073fea7524b80374`, resolved from its release tag; installed package/platform metadata says 3.4.0. No reliance on CLI help or old issues as proof.

The intended hosted temporary-login path sets SESSION ROLE postgres on connection checkout; a direct postgres password connection already has that current_user. Thus **postgres is the source-established effective user on successful intended connection setup**, while the exact target session remains unobserved. Custom URL users are not universally converted. M001 retains its own assertion.

The old authored transaction commands selected sequential execution with history inserted after the authored COMMIT. The revised file selects one protocol batch: all migration statements, role restore if needed, and version-history insert before one Sync. PostgreSQL [extended-query semantics](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY) make that an implicit transaction. An assertion/history error rolls back that batch; this is source/protocol evidence, not a hosted rollback experiment.

History-schema/table initialization is a separate earlier transaction, so an empty history ledger may remain on failure. Other migrations, Vault updates, role initialization, and optional seeds are not part of M001's atomic unit. Passwordless connection setup itself can mint a temporary login role. No such connection was attempted. Missing config.toml uses defaults in this release's db configuration loader; old config-diff failures do not establish that push requires the file.

Feasibility verdict: the reviewed runner path supports revised M001's transaction/creator requirements in source. Hosted installation, ownership-transfer permissions, exact automatic membership, and resulting protections remain unverified. No database installation is approved by this report.

## 4. Local setup status

Host tools inspected: Node `26.13.1`, npm `11.20.0`, Git `2.56.1.windows.1`. Host Node 26 is outside the PDF's Node 22/24 gate. A temporary workspace-local **Node 24.23.0** was installed and used for final checks; `.nvmrc` selects 24 and package engines require 22.x or 24.x. Vercel runtime support is not verified because deployment is outside scope.

Pinned direct packages include Next `16.4.6`, React/React DOM `19.3.1`, TypeScript `6.0.3`, Tailwind `4.3.5`, Supabase JS `2.120.0`, Supabase SSR `0.12.7`, Zod `4.6.7`, React Hook Form `7.92.0`, Lucide `1.85.0`, Playwright `1.65.1`, ESLint `9.39.5`, eslint-config-next `16.4.6`; full exact versions are in package.json/lockfile. A shadcn-compatible local button and registry config are included. No business UI libraries/features were added beyond foundation dependencies.

TypeScript 7 initially failed peer compatibility and was replaced with 6.0.3. ESLint 10 was also checked but its React/a11y plugin peers do not accept it; pinned 9.39.5 matches their ranges. npm marks ESLint 9 deprecated/unsupported: this is an outstanding tooling-maintenance limitation, not concealed by forcing peer dependencies. Final `npm ls --all` exits zero; platform-specific optional packages are appropriately absent. Install audit reported zero vulnerabilities at the time of installation.

Turbopack failed during CSS child-process startup in both sandboxed and elevated local builds. `dev` and `build` scripts now use the supported Webpack mode. Final Webpack build passes. An intermediate Webpack rebuild also encountered filesystem EPERM during overlapping build activity; the final standalone build completed successfully. No deployment occurred.

Supabase browser/server clients accept only the approved URL and a public publishable-key prefix. Example key is empty. No service-role/secret credentials are used. The server client binds to request cookies and uses no-store fetches. Proxy refreshes cookies and preserves response cookies; authorization is independently enforced by protected pages and role layouts using verified `getUser()` plus validated `get_my_profile()` data. The profile id must match the verified user, role must be one of two values, and is_active must be true. React cache is request-render deduplication only. All application routes are explicitly or effectively dynamic; private responses are no-store.

Login uses email/password and generic errors, no signup or user-controlled return URL. Logout uses local Auth sign-out and cookie changes; real-session logout/cache behavior remains untested. Root routes the verified profile to its role home. Cross-role access redirects to a generic access-denied login state. Role pages contain honest unavailable-feature text, no invented metrics. No accounts or Auth settings were created/modified.

## 5. Tests actually run and results

| Check | Actual result and limit |
| --- | --- |
| Workspace/tools/linked ref | Inspected; root not a Git repository, ref matches. This is not a fresh hosted verification. |
| CLI `--version` | Failed on denied telemetry file write; package metadata independently confirms 3.4.0. |
| CLI exact source and classifier | PASS: 41 statements, no transaction controls, no pipeline-incompatible statements; seven defaults, one table, three functions, two empty-path definers; grant/trigger ordering regression checks pass. No database connected. |
| SQL syntax parser | PASS: pgsql-parser 18.4.9, PostgreSQL grammar 180006, 41 statements. Not PG17 runtime/PLpgSQL execution validation. |
| Clean `npm ci --no-audit --no-fund` under Node 24 | PASS. Initial Node26 install emitted engine warnings; final clean install used supported Node24. |
| `npm ls --all` | PASS after resolving peer mismatch and clean install; exit 0. |
| `npm run lint` | PASS. |
| `npm run typecheck` | PASS, including generated route types. Final build also typechecks final root-page change. |
| `npm test` | PASS, 3 unit tests covering both roles, malformed/missing/inactive/foreign profile denial, metadata-only denial, and wrong-project/secret-key config rejection. Tests validate local logic, not real JWTs. |
| Production build | Turbopack failed twice; intermediate Webpack EPERM; final `next build --webpack` PASS with dynamic /, /login, /attendant, /manager. |
| Offline browser smoke | PASS: 1 Playwright test in installed Edge, 390x844 viewport; visible login, disabled sign-in without config, no horizontal overflow, / and both role routes redirect 307 to /login with no-store, no external browser requests. Sandboxed startup was unreachable and interrupted; elevated local-only retry passed in 5.3s. Mobile screenshot inspected. |
| Hosted migration/catalog/rollback/real JWT tests | NOT RUN; prohibited in this task. |

Commands used a workspace-local Node executable to invoke npm's CLI because the installed Windows npm shim otherwise chose host Node26. Temporary CLI upstream tests were read but not run. No SQL was executed locally or remotely. No db push, migration up, dry run, remote query, deployment, Auth mutation, commit, or push was run.

## 6. Remaining blockers

- M001 is unapplied. Actual PG17 role creation, ownership transfers, exact residual membership, CREATE cleanup, ACL/default ACL state, FORCE RLS behavior, and history rollback are not verified.
- No public publishable key is configured, no authorized accounts exist in this task, and Auth provider/signup/redirect/session settings have not been reviewed or changed. Login, reload/logout, cross-role, missing/inactive real-user tests and direct role PATCH denial need separately approved hosted work.
- One project only; there is no separate hosted rehearsal. Fresh target/catalog/history inspection and a reviewed recovery plan are required before authorizing installation. Old observations must not be treated as current state.
- ESLint 9 deprecation remains until compatible React/a11y tooling is available; Webpack is the validated local bundler. Host Node must be switched to 22/24 for ordinary developer commands. Deployment runtime remains unverified.
- No full M1 acceptance, public URL, commit hash, or deployment evidence can be claimed.

## 7. Exact next action

**Review this report and the revised migration hash; then separately authorize a read-only pre-installation verification on `myejcmouwulpsmwvbbcz`.** That approval must explicitly cover any temporary-login-role initialization if passwordless CLI access is chosen; otherwise use an approved existing postgres connection. Verify current target, version, current_user/session_user, prerequisites, memberships, schema/default ACLs and migration history, and establish recovery before proposing installation.

Only after that review and a distinct database-mutation approval should M001 be applied using the pinned runner, with the exact remote ref, Vault skipped, and no seed/custom-role flags. This report does not authorize or execute that action. Stop on any failed assertion, inspect state/history, and diagnose instead of weakening protections or repairing history to pretend success. Account provisioning/Auth settings and real-JWT acceptance tests remain separate approvals. Do not advance to M2.

