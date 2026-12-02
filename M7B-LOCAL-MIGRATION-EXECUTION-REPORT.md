# FuelShift — M7B Local Migration Execution Report

- **Date:** 2026-12-02
- **Target Database:** Disposable local Supabase stack (`tmp/local-supabase`, PostgreSQL `17.12` on `127.0.0.1:54322`)
- **CLI Tooling:** Supabase CLI `v3.4.0` (`supabase.cmd --workdir tmp/local-supabase db reset --no-seed --yes`)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was NEVER contacted, inspected, or modified. M001 remains the only deployed remote migration.**
- **Overall Execution Verdict:** **LOCAL MIGRATIONS PASSED (`M001`–`M008` applied sequentially on PostgreSQL `17.12`) — M1B JWT/RLS acceptance remains NOT RUN; NOT yet cleared for production deployment.**

## 1. Distinct Verification Scope Boundaries

| Verification Layer | Status | Scope & Notes |
| :--- | :--- | :--- |
| **1. Source / Static / Build Validation** | **PASS** | `check-m001-runner.mjs` through `check-m008-grants.mjs` (`0` errors), `npm test` (`29/29`), `eslint src tests`, `next typegen && tsc --noEmit`, `next build --webpack`, `.next/static/*.js` scan (`44` chunks clean) |
| **2. Disposable Local PostgreSQL `M001`–`M008` Execution** | **PASS** | Clean `db reset --no-seed --yes` replayed all `8` migrations (`20261201000100`–`20261201000800`) sequentially without skipping or patching unrelated files |
| **3. Live PostgreSQL `17.12` Catalog & Rollback Verification** | **PASS** | Verified `8` tables, forced RLS, `26` policies, `57` constraints, `20` indexes, `11` triggers, `45/45` owner/search_path invariants, exact `45`-function ACL matrix, M001 `pg_auth_members` restoration, and transactional `ROLLBACK` behavior |
| **4. M1B Authenticated JWT / RLS E2E Acceptance** | **NOT RUN** | Intentionally not started in this milestone; required before any production release decision |

## 2. Membership Behavior Diagnosis (Rolled-Back Pre-Edit Test)

Prior to modifying M008, direct PostgreSQL `17.12` catalog inspection proved why M008 initially failed with `42501: permission denied for function guard_profile_mutation` and verified safe restoration inside `BEGIN; ... ROLLBACK;`:

1. **Baseline M001 Row (`pg_catalog.pg_auth_members`):**
   - `membership_oid = 18212`, `roleid = 18211 (fuelshift_rpc_owner)`, `member = 16384 (postgres)`, `grantor = 10 (supabase_admin)`, `admin_option = true`, `inherit_option = false`, `set_option = false`.
2. **Temporary Grant Addressed Distinct Grantor Row:**
   - Executing `GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;` added a separate row (`membership_oid = 18603`, `grantor = 16384 (postgres)`, `admin_option = false`, `inherit_option = false`, `set_option = true`) without altering `membership_oid = 18212`.
3. **Scoped Role Switch & Revoke Preserved Original Row OID:**
   - `SET ROLE fuelshift_rpc_owner;` succeeded (`current_user = fuelshift_rpc_owner`, `session_user = postgres`), permitting function ACL modifications.
   - `RESET ROLE;` followed by `REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;` deleted strictly `membership_oid = 18603`, leaving **only** `membership_oid = 18212` intact (`grantor = supabase_admin`, `admin_option = true`, `inherit_option = false`, `set_option = false`).
4. **Full Transaction Rollback:**
   - Rolling back reverted both ACL changes (`set_threshold` returned to `authenticated = false`) and any active role state (`post_rollback_user = postgres`).

## 3. Sequential Local Execution Results (`M001` → `M008`)

Executed cleanly via `supabase.cmd --workdir tmp/local-supabase db reset --no-seed --yes` with workspace migration SHA256 hashes synced identically into `tmp/local-supabase/supabase/migrations/`:

| Order | Migration File | SHA256 | Applied Cleanly? | Notes |
| :---: | :--- | :--- | :---: | :--- |
| 1 | [20261201000100_m001_foundation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000100_m001_foundation.sql) | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | **Yes** | Unmodified; `39` statements |
| 2 | [20261201000200_m002_config_and_audit.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000200_m002_config_and_audit.sql) | `72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610` | **Yes** | `99` statements |
| 3 | [20261201000300_m003_shift_domain.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000300_m003_shift_domain.sql) | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | **Yes** | Unmodified; `66` statements |
| 4 | [20261201000400_m004_shift_opening_and_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql) | `ABE1412D9DB0BB0282E56828B4E270630B6BF81E32EE72139E97474D285F7D3F` | **Yes** | `33` statements |
| 5 | [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql) | `664F12C37B8596E69623A26C6555BEFE114EA50AB0625CF3CF78A949B1DC603D` | **Yes** | `27` statements |
| 6 | [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql) | `11720AD66785025DA2FF65A21C0995F0B2BCCD45AD5C1C3683E72668192A911E` | **Yes** | `30` statements |
| 7 | [20261201000700_m007_dashboard_nozzles_history_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql) | `DD73A008F7F83A36FE71531DE3A5BB8FE5BFFBCAD0BB8F9D3AF9F319C5F7E7D6` | **Yes** | `15` statements |
| 8 | [20261201000800_m008_authenticated_rpc_grants.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql) | `06F035A6D2405523E08245D0F1B19002D45C3360C57D67E4FB130322B4BB7F6B` | **Yes** | Scoped `fuelshift_rpc_owner` role-switch applied all `74` statements and restored M001 membership cleanly |

Disposable local Supabase was cleanly stopped (`supabase.cmd --workdir tmp/local-supabase stop`) after catalog verification.

## 4. Remaining Pre-Release Blockers

1. **M1B Authenticated JWT/RLS Acceptance Testing (`NOT RUN`):** Execute live local Auth/PostgREST tests (`A01`–`A12` and QA cases `T01`–`T34`).
2. **Production Governance (`myejcmouwulpsmwvbbcz` UNTOUCHED):** Do not execute `M002`–`M008` against production until M1B + QA runtime acceptance and explicit deployment authorization are complete.
