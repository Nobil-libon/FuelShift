# M001 Final Production Preflight Report

**Final Verdict: `READY FOR EXPLICIT EXECUTION APPROVAL`**

Read-only production preflight completed for **FuelShift (`myejcmouwulpsmwvbbcz`)**. No migration was executed, no temporary login role was initialized, no database object or Auth setting was modified, and no project files were altered.

- **Preflight timestamp (local):** 2026-12-01 20:29:32 IST (`+05:30`)
- **Remote observation timestamp (UTC):** `2026-12-01T14:59:32.88727+00:00`
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production)
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Migration file:** `supabase/migrations/20261201000100_m001_foundation.sql`
- **Migration SHA256:** `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`

---

## 1. Requirement Status Summary

| Requirement Area | Status | Notes |
| --- | --- | --- |
| Linked project ref (`myejcmouwulpsmwvbbcz`) | **PASS** | `supabase\.temp\project-ref` and `linked-project.json` match `myejcmouwulpsmwvbbcz`. |
| Migration SHA256 & local validation report | **PASS** | Hash `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`; `M001-FINAL-LOCAL-VALIDATION-REPORT.md` present. |
| Statement structure & Auth dependency removal | **PASS** | 39 top-level statements; 0 runtime `auth.uid()` calls; 0 Auth schema/function grants. |
| Pending migration inventory | **PASS** | Only `20261201000100_m001_foundation.sql` exists locally; remote `schema_migrations` absent. |
| Side-effect configuration check (`config.toml`, seeds, roles) | **PASS** | No `supabase/config.toml`, seed files, or `supabase/roles.sql` exist. |
| Fresh remote read-only catalog inventory | **PASS** | PG 17.12 healthy (`in_recovery=false`); all M001 objects & roles absent; Auth grant-option limitation confirmed unchanged. |
| CLI 3.4.0 execution identity (`postgres`) | **UNVERIFIED** | Expected `current_user='postgres'` proven from CLI 3.4.0 source; actual local env lacks `SUPABASE_DB_PASSWORD`/URL and temp-role setup is prohibited here. |
| Hosted DDL/PLpgSQL execution & real-user JWT acceptance | **UNVERIFIED** | Requires separately approved execution and post-install hosted JWT testing. |

---

## 2. Local Integrity & Pending Migration Inventory

1. **Linked project target:** `supabase\.temp\project-ref` contains `myejcmouwulpsmwvbbcz`. `supabase\.temp\linked-project.json` identifies `{"ref":"myejcmouwulpsmwvbbcz","name":"FuelShift","organization_id":"eblduhlghbcxupszutly","organization_slug":"eblduhlghbcxupszutly"}`.
2. **Migration hash & validation artifact:**
   - `supabase/migrations/20261201000100_m001_foundation.sql` (8,830 bytes, LF): `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`.
   - `M001-FINAL-LOCAL-VALIDATION-REPORT.md` exists and records all local checks passing after the `scripts/check-m001-runner.mjs` update.
3. **Statement & Auth-dependency status (verified in local validation):**
   - 39 top-level SQL statements (0 transaction control, 0 pipeline-incompatible).
   - 0 runtime `auth.uid()` calls remain; 4 approved `pg_catalog.current_setting(...)` JWT claim expressions in place.
   - 0 `GRANT ... auth` statements remain; `auth.users(id)` FK on `public.profiles` retained.
4. **Pending migration files:**
   - Directory `supabase\migrations\` contains **only one file**:
     - `supabase/migrations/20261201000100_m001_foundation.sql`
   - Because remote `supabase_migrations.schema_migrations` does not exist yet (`migration_table: null`), **exact pending migration list on `db push` = `["20261201000100_m001_foundation.sql"]`** (1 file). No other pending migration files exist.
5. **Project configuration / seed / custom-role inspection:**
   - `supabase/config.toml`: **absent**.
   - Seed files under `supabase/`: **none**.
   - Custom role file (`supabase/roles.sql`): **absent**.
   - Contents of `supabase/` are strictly `supabase/.temp/*` and `supabase/migrations/20261201000100_m001_foundation.sql`.

---

## 3. Fresh Remote Read-Only Inventory

Executed strictly read-only via:
```powershell
supabase.cmd db query --remote=myejcmouwulpsmwvbbcz --read-only --file "<scratch>\preflight.sql" -o json
```
Exit code `0`. CLI stderr confirmed `Target: project FuelShift (myejcmouwulpsmwvbbcz) · production`.

- **Project identity & health:**
  - `current_database`: `postgres`
  - `in_recovery`: `false`
  - `observed_at_utc`: `2026-12-01T14:59:32.88727+00:00`
- **PostgreSQL version:** `17.12` (`server_version_num = 170012`, `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`).
- **Read-only query database identity:** `current_user = supabase_read_only_user`, `session_user = supabase_read_only_user` (Management API read-only endpoint; not the migration executor).
- **M001 foundation object absence:**
  - `fuelshift_rpc_owner`: `false`
  - `public.profiles`: `null`
  - `public.role`: `null`
  - `private` schema: `false`
  - `private.active_role()`: `null`
  - `private.guard_profile_mutation()`: `null`
  - `public.get_my_profile()`: `null`
- **Migration history status:**
  - `supabase_migrations` schema: `false`
  - `supabase_migrations.schema_migrations`: `null` (did not query the non-existent table; did not initialize history).
- **`fuelshift_rpc_owner` memberships:** `[]` (no incoming or outgoing memberships).
- **Current `public` / `private` schema privileges:**
  - `public`: owner `pg_database_owner`, ACL `{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner,postgres=U/pg_database_owner,anon=U/pg_database_owner,authenticated=U/pg_database_owner,service_role=U/pg_database_owner}`.
  - `private`: absent.
- **Current `postgres` default ACLs (`pg_default_acl`):**
  - `public` (`namespace_oid = 2200`):
    - Sequences (`S`): `{postgres=rwU/postgres}`
    - Functions (`f`): `{postgres=X/postgres}`
    - Tables (`r`): `{postgres=arwdDxtm/postgres,anon=Dxtm/postgres,authenticated=Dxtm/postgres,service_role=Dxtm/postgres}`
  - `storage` (`namespace_oid = 16542`):
    - Sequences (`S`): `{postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}`
    - Functions (`f`): `{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}`
    - Tables (`r`): `{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}`
  - `(global)` (`namespace_oid = 0`): no existing rows.
- **`postgres` & Auth catalog privileges (confirming grant-option limitation unchanged):**
  - `createrole: true`, `superuser: false`, `bypassrls: true`, `database_create: true`.
  - `public_usage: true`, `public_create: true`, `public_create_grantable: true`.
  - `auth_users_references: true`.
  - `auth_usage: true`, `auth_usage_grantable: false`.
  - `auth_uid_execute: true`, `auth_uid_execute_grantable: false`.
  - `auth` schema owner `supabase_admin`, ACL `{supabase_admin=UC/supabase_admin,anon=U/supabase_admin,authenticated=U/supabase_admin,service_role=U/supabase_admin,supabase_auth_admin=UC/supabase_admin,dashboard_user=UC/supabase_admin,postgres=U/supabase_admin}`.
  - `auth.uid()` owner `supabase_auth_admin`, ACL `{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}`.
  - Result: The Auth delegation blocker remains present on the platform, and M001's approved JWT claim replacement avoids it cleanly without requiring `auth` schema grants.

---

## 4. CLI 3.4.0 Execution Path, Identity & Side-Effect Analysis

Based on direct inspection of `tmp/cli/source` (`ac6b3b6b68d76e1a70d5f9b0073fea7524b80374`, Supabase CLI `3.4.0`):

1. **Expected `current_user` and `session_user`:**
   - **Password-authenticated `postgres` path** (`--password`, `SUPABASE_DB_PASSWORD`, or `.env*`): `db-config.layer.ts` (`resolveLinkedConn`, line 655) connects as `user: "postgres"` (or pooler user preserving `postgres` / `postgres.<ref>`), yielding `current_user = 'postgres'` and `session_user = 'postgres'`.
   - **Passwordless / temporary-login path** (`cli_login_*` or `supabase_admin`): `db-connection.sql-pg.layer.ts` (`needsRoleStepDown`, lines 55–57 & 86–89; `poolStepDownVerify`, line 580; `acquirePgPoolConnection`, lines 896–901) issues `SET SESSION ROLE postgres` on every physical connection checkout/setup, yielding `current_user = 'postgres'` while `session_user` is the provisioned `cli_login_*` role (or `supabase_admin`).
2. **Conditions required for the normal `postgres` execution path:**
   - Either a valid database password for `postgres` supplied explicitly at execution time (`--password` / `SUPABASE_DB_PASSWORD`), or an authorized passwordless temporary login-role flow (`initLoginRole`) with `SET SESSION ROLE postgres` succeeding before M001's opening `IF current_user <> 'postgres'` gate.
3. **Actual local environment check (no secret values inspected/printed):**
   - Only `.env.example` exists in `C:\Users\nobil\FuelShift` (no `.env`, `.env.local`, or `supabase/config.toml`).
   - Shell environment variables `SUPABASE_DB_PASSWORD`, `SUPABASE_DB_URL`, `SUPABASE_ACCESS_TOKEN`, `POSTGRES_URL`, and `DATABASE_URL` are all unset (`False`).
   - **Consequence:** The local environment does **not** currently hold an approved database password/URL configuration. Running `supabase db push` without `--password` or `SUPABASE_DB_PASSWORD` **would trigger temporary login-role initialization (`initLoginRole`)** per `db-config.layer.ts` (lines 521–524, 594, 687). Because initializing temporary login roles and mutating remote state are prohibited here, **actual migration-session identity remains `UNVERIFIED`**.
4. **`db push` side-effect analysis (`push.handler.ts` & `db-push-core.ts`):**
   - **Vault:** `supabase/config.toml` does not exist, so `toml.vault` is empty (`vaultSecrets.some(s => s.resolved)` is false). Passing `--skip-vault` at execution time additionally ensures `includeVault = false` and skips `[db.vault]` resolution entirely.
   - **Seed files:** `includeSeed` defaults to `false` (unless `--include-seed` is passed) and no seed files exist.
   - **Custom roles (`supabase/roles.sql`):** `includeRoles` defaults to `false` (unless `--include-roles` is passed) and `supabase/roles.sql` does not exist.
   - **Migration history table creation:** `listRemoteMigrations(session)` initializes `supabase_migrations.schema_migrations` in a separate step *before* M001's extended-query batch. If M001 fails and rolls back, an empty `supabase_migrations.schema_migrations` table may remain.

---

## 5. Future Hosted JWT Acceptance Checklist (Post-Execution Only)

Do not execute until M001 is explicitly approved and installed.

- [ ] **Missing JWT subject:** Call `get_my_profile()` and query `public.profiles` with neither `request.jwt.claim.sub` nor `request.jwt.claims` set -> `get_my_profile()` returns `{"ok": false, "code": "UNAUTHENTICATED", ...}`; `SELECT` on `public.profiles` returns 0 rows.
- [ ] **Empty subject (`''`):** Set `request.jwt.claim.sub = ''` and `request.jwt.claims = ''` (or `{}` with no `sub`) -> returns `UNAUTHENTICATED` / 0 rows (no cast error).
- [ ] **Valid subject (`request.jwt.claim.sub`):** Real `ATTENDANT` JWT sets `request.jwt.claim.sub` to active user UUID -> `get_my_profile()` returns `ok: true` with caller's profile.
- [ ] **Malformed UUID:** Non-empty invalid UUID in `sub` (e.g., `'not-a-uuid'`) -> raises PostgreSQL `invalid input syntax for type uuid` error (fail-closed; no access granted).
- [ ] **Valid claims JSON fallback:** Unset/empty `request.jwt.claim.sub` with `request.jwt.claims = '{"sub":"<active-user-uuid>"}'` -> falls back to `claims->>'sub'` and succeeds for active caller.
- [ ] **Malformed claims JSON:** Unset/empty `request.jwt.claim.sub` with `request.jwt.claims = '{bad-json'` -> raises PostgreSQL `jsonb` parse error (fail-closed; no access granted).
- [ ] **Active attendant access:** Authenticated as active `ATTENDANT` -> `get_my_profile()` returns own profile; `SELECT * FROM public.profiles` returns only own row; `INSERT`/`UPDATE`/`DELETE` denied.
- [ ] **Inactive attendant denial:** Authenticated as `ATTENDANT` with `is_active = false` -> `get_my_profile()` returns `FORBIDDEN`; `SELECT * FROM public.profiles` returns 0 rows.
- [ ] **Active manager access:** Authenticated as active `MANAGER` -> `get_my_profile()` returns own profile; `SELECT * FROM public.profiles` returns staff rows per `profiles_authenticated_read`.
- [ ] **Cross-user profile access denial:** Authenticated as active `ATTENDANT` querying another user's `id` -> `SELECT` returns 0 rows; `private.active_role()` cannot be called to read another user's role.

---

## 6. Incident Recovery Checklist (No Blind Retry / No Destructive Cleanup)

1. **Migration fails before commit:**
   - **Expected behavior:** M001 runs as one extended-query batch with no embedded `BEGIN`/`COMMIT`; any SQL or `DO $$` assertion error aborts the implicit transaction and rolls back all M001 DDL/ACL/role/history-row changes.
   - **Action:** Stop immediately. Run a read-only catalog inspection (`fuelshift_rpc_owner`, memberships, `public.profiles`, `public.role`, `private` schema, `pg_default_acl`, and `supabase_migrations.schema_migrations`). Note that an empty `supabase_migrations.schema_migrations` table may exist because history setup commits before M001. Diagnose the exact SQL error from logs before any new plan. Do **not** blindly retry or run `migration repair`.
2. **Connection drops with uncertain commit status:**
   - **Action:** Stop and **do not** re-run `db push`. Run a read-only catalog inspection to check whether `20261201000100` is recorded in `supabase_migrations.schema_migrations` and whether M001 objects (`fuelshift_rpc_owner`, `public.profiles`, `private`, functions, and Option A membership) committed. Because M001's opening `DO $$` block rejects existing objects, never bypass it or mark history manually without a reviewed remediation plan.
3. **Migration commits, but application / JWT acceptance fails:**
   - **Action:** Keep the committed database state untouched for inspection. Capture failing PostgREST / PostgreSQL error codes and inspect `pg_proc` ownership, `proconfig` (`search_path=''`), `pg_policy`, `pg_auth_members`, and `pg_default_acl` read-only. Prepare a reviewed forward migration (`M002`) rather than destructively dropping objects or using `migration repair`.
4. **Migration history row exists, but expected objects are missing (or objects exist without history row):**
   - **Action:** Freeze all deployments immediately. Run a complete read-only inventory of `supabase_migrations.schema_migrations` and all M001 objects/roles/ACLs/memberships. Escalate for a targeted forward reconciliation plan. **Never** execute `supabase migration repair`, `DROP ROLE`/`DROP SCHEMA` cleanup, or blind re-execution.

---

## 7. Final Verdict

**`READY FOR EXPLICIT EXECUTION APPROVAL`**

- All local integrity, hash, statement-splitting, SQL-parser, unit-test, lint, and typecheck prerequisites pass on `supabase/migrations/20261201000100_m001_foundation.sql` (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`).
- Fresh remote read-only catalog evidence (`2026-12-01T14:59:32.88727+00:00`) confirms `FuelShift (myejcmouwulpsmwvbbcz)` is healthy on PostgreSQL `17.12` with all M001 target objects and `supabase_migrations.schema_migrations` absent.
- Execution remains **blocked on explicit user authorization**, supply/approval of the `postgres` connection method (to avoid unapproved `initLoginRole` provisioning), `--skip-vault`, and post-install hosted JWT acceptance testing.
