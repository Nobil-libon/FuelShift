# FuelShift — M7 Disposable Database Runtime Validation Plan (M001–M008)

- **Date:** 2026-12-02
- **Current Live DB Validation Status:** **NOT EXECUTED** (`dockerDesktopLinuxEngine` unavailable locally; M002–M008 not applied to production `myejcmouwulpsmwvbbcz`.)
- **Production Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.**

## 1. Strict Migration Execution Order

Run inside a **disposable local or staging PostgreSQL 17 / Supabase** database only after confirming target ref is **not** `myejcmouwulpsmwvbbcz` (unless explicitly authorized at final release after M1B + staging pass):

1. `20261201000100_m001_foundation.sql` (`SHA256=665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`, 39 stmts)
2. `20261201000200_m002_config_and_audit.sql` (`SHA256=62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3`, 99 stmts)
3. `20261201000300_m003_shift_domain.sql` (`SHA256=BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0`, 66 stmts)
4. `20261201000400_m004_shift_opening_and_reads.sql` (`SHA256=D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D`, 33 stmts)
5. `20261201000500_m005_shift_draft_reconciliation.sql` (`SHA256=9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40`, 27 stmts)
6. `20261201000600_m006_manager_review_approval.sql` (`SHA256=3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248`, 30 stmts)
7. `20261201000700_m007_dashboard_nozzles_history_reads.sql` (`SHA256=73D8877640B8C036F2499014C4FA0FE471CBC3C7294F53000800711F92DCE3B3`, 15 stmts)
8. `20261201000800_m008_authenticated_rpc_grants.sql` (`SHA256=464AE4C0D9FC516555FE74A8CA5430B8C385D8611AEFF03B2E6814A951EA7BE7`, 69 stmts)

## 2. Pre-Migration, Execution & Post-Migration Catalog Verification

- **Pre-migration gates:** Verify PostgreSQL `17.x`, `supabase_migrations.schema_migrations` state, creator role `postgres`, Supabase CLI 3.4.0 extended-query batch execution (no top-level `BEGIN/COMMIT`), and absence of ad-hoc `auth.users` or `system_settings` corruption.
- **Post-migration catalog checks (read-only SQL):**
  1. `pg_roles` for `fuelshift_rpc_owner`: `rolcanlogin = false`, `rolinherit = false`, `rolbypassrls = false`, `rolsuper = false`, `rolcreatedb = false`, `rolcreaterole = false`, `rolreplication = false`.
  2. `pg_auth_members`: single Option A row (`postgres` member of `fuelshift_rpc_owner` granted by `supabase_admin` with `admin_option = true, inherit_option = false, set_option = false`), and `fuelshift_rpc_owner` is NOT a member of any role.
  3. `pg_proc`: verify `COUNT(*) = 20` in `public` and `COUNT(*) = 25` in `private`, ALL owned by `fuelshift_rpc_owner` with `proconfig` containing `'search_path='`.
  4. `pg_proc.proacl`: verify `PUBLIC`, `anon`, and `service_role` have zero `EXECUTE` ACL entries across all 45 routines; verify `authenticated` has `EXECUTE` ONLY on the 20 public RPCs + 2 RLS policy helpers.
  5. `information_schema.table_privileges` & `pg_policies`: verify `FORCE ROW LEVEL SECURITY` enabled on all 8 tables, `authenticated` has `SELECT`-only grants on 7 `public.*` tables and zero privileges on `private.mutation_requests`.
  6. `pg_trigger`: confirm all M001–M003 guards remain attached (`guard_profile_mutation`, `guard_system_settings_mutation`, `guard_nozzles_mutation`, `guard_nozzle_lifecycle`, `guard_shifts_mutation`, `guard_shift_readings_mutation`, `guard_shift_collections_mutation`, `guard_shift_audit_logs_immutable`, `guard_shift_audit_logs_no_truncate`, `guard_mutation_requests_immutable`, `guard_mutation_requests_no_truncate`).

## 3. Rollback & Recovery Strategy

- **Transactional pre-commit rollback:** Each migration executes atomically as one CLI pipeline transaction (`do $$` pre/post assertions roll back the entire migration automatically if any invariant fails).
- **Forward-fix preference post-commit:** Never delete applied migration history or drop guard triggers in staging/production. If a schema or permission defect is found after commit in a persistent environment, apply a reviewed forward corrective migration (`M009+`).
- **Pre-release backup:** Capture an authorized logical backup (`pg_dump --schema=public --schema=private`) and verify Auth user provisioning metadata before applying M002–M008 to any live hosted instance.
