# FuelShift — M7B Local Migration Execution Report

- **Date:** 2026-12-02
- **Target Database:** Disposable local Supabase stack (`tmp/local-supabase`, PostgreSQL `17.12` on `127.0.0.1:54322`)
- **CLI Tooling:** Supabase CLI `v3.4.0` (`supabase.cmd --workdir tmp/local-supabase db push --skip-vault --yes`)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was NEVER contacted or modified. M001 remains the only deployed remote migration.**
- **Overall Execution Verdict:** **PARTIAL (`M001`–`M007` PASSED locally; `M008` FAILED atomically at Statement 1)**

## 1. Per-Migration Local Execution Results

| Order | Migration File | Applied Cleanly? | Statement Count / Splitter Notes | Local Result |
| :---: | :--- | :---: | :--- | :--- |
| 1 | [20261201000100_m001_foundation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000100_m001_foundation.sql) | **Yes** | `39` statements | **PASS** (recorded in `supabase_migrations.schema_migrations`) |
| 2 | [20261201000200_m002_config_and_audit.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000200_m002_config_and_audit.sql) | **Yes** | `99` statements (`DO $$` `'public'` assertion fixed) | **PASS** (recorded in `schema_migrations`) |
| 3 | [20261201000300_m003_shift_domain.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000300_m003_shift_domain.sql) | **Yes** | `66` statements | **PASS** (recorded in `schema_migrations`) |
| 4 | [20261201000400_m004_shift_opening_and_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql) | **Yes** | `33` statements (`DO $$` `'public'` assertion fixed) | **PASS** (recorded in `schema_migrations`) |
| 5 | [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql) | **Yes** | `27` statements (`DO $$` `'public'` assertion fixed) | **PASS** (recorded in `schema_migrations`) |
| 6 | [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql) | **Yes** | `30` statements (`DO $$` `'public'` assertion fixed) | **PASS** (recorded in `schema_migrations`) |
| 7 | [20261201000700_m007_dashboard_nozzles_history_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql) | **Yes** | `15` statements (`DO $$` `'public'` assertion fixed) | **PASS** (recorded in `schema_migrations`) |
| 8 | [20261201000800_m008_authenticated_rpc_grants.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql) | **No** | Failed at **Statement 1** of `69` (`DbPushApplyError`) | **FAIL (`SQLSTATE 42501`)** — rolled back atomically |

## 2. Exact M008 Failure Analysis & Rollback Verification

- **Failing Statement (`Statement 1` of M008):**
  ```sql
  REVOKE ALL ON FUNCTION private.guard_profile_mutation() FROM PUBLIC, anon, authenticated, service_role
  ```
- **Observed PostgreSQL Error:**
  `ERROR: permission denied for function guard_profile_mutation (SQLSTATE 42501)`
- **Confirmed Root Cause (`pg_auth_members` & `pg_proc.proowner`):**
  1. All 45 functions (`20` in `public`, `25` in `private`) have `proowner = fuelshift_rpc_owner` per the M001 Option A ownership boundary.
  2. In `pg_catalog.pg_auth_members`, the non-superuser migration role `postgres` holds membership in `fuelshift_rpc_owner` (granted by `supabase_admin`) with:
     - `admin_option = true`
     - `inherit_option = false`
     - `set_option = false`
  3. Because `inherit_option = false`, `postgres` does not inherit object ownership from `fuelshift_rpc_owner`. Executing `REVOKE ALL` / `GRANT EXECUTE` directly as `postgres` on functions owned by `fuelshift_rpc_owner` is rejected with `SQLSTATE 42501`. Because `set_option = false`, `postgres` cannot execute `SET ROLE fuelshift_rpc_owner` unless `postgres` (holding `admin_option = true`) executes a temporary scoped role-switch pattern (`GRANT fuelshift_rpc_owner TO postgres WITH SET TRUE;` -> `SET ROLE fuelshift_rpc_owner;` -> grants -> `RESET ROLE;` -> `REVOKE fuelshift_rpc_owner FROM postgres;`).
- **Rollback & Isolation Check:**
  - `supabase_migrations.schema_migrations` in local PostgreSQL `17.12` contained strictly versions `20261201000100` through `20261201000700`. Version `20261201000800` was **absent**, proving M008 rolled back cleanly as a single transaction.
  - Because `M008` did not apply, local `M1B` authenticated JWT/RLS E2E testing was **not started** (per stop gate).
  - Disposable local Supabase stack (`supabase_db_local-supabase`) was cleanly stopped (`supabase.cmd --workdir tmp/local-supabase stop`) after catalog verification, leaving Docker volumes intact for authorized follow-up.

## 3. Required Next Authorization

A separate, explicit migration authorization is required before editing [20261201000800_m008_authenticated_rpc_grants.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql) to adopt the scoped `fuelshift_rpc_owner` role-switch pattern and re-run disposable local M001–M008 + M1B runtime validation.
