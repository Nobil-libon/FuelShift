# FuelShift — M7B Migration Assertion Correction Report

- **Date:** 2026-12-02
- **Repository:** `C:\Users\nobil\FuelShift` (`https://github.com/Nobil-libon/FuelShift`, `main`)
- **Authorization Scope:** Replace only the incorrect uppercase `'PUBLIC'` pseudo-role string literal with lowercase `'public'` where passed as the first argument to `pg_catalog.has_function_privilege()` across M002, M004, M005, M006, M007, and M008.
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was NOT modified. M001 remains the only deployed FuelShift migration.**

## 1. Root Cause Summary

In PostgreSQL, `PUBLIC` (unquoted SQL keyword in `REVOKE ... FROM PUBLIC` / `GRANT ... TO PUBLIC`) refers to the special pseudo-role, whereas string-argument privilege inspection functions such as `pg_catalog.has_function_privilege(role_name, function_sig, privilege)` resolve role names case-sensitively and require lowercase `'public'`. Passing `'PUBLIC'` failed cleanly during local PostgreSQL 17.12 migration execution with `ERROR: role "PUBLIC" does not exist` (`SQLSTATE 42704`).

M001 and M003 did not contain `'PUBLIC'` string literals inside `has_*_privilege()` assertions and remained **byte-for-byte unchanged**.

## 2. Exact Migration Diff Inventory (21 Replacements Across 6 Files)

`git diff --stat supabase/migrations/` confirms strictly **6 files changed, 21 insertions(+), 21 deletions(-)** with zero logic, schema, RLS, trigger, ownership, or grant changes:

| Migration | File | Modified Lines | Replacements | Old SHA256 | New SHA256 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **M001** | [20261201000100_m001_foundation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000100_m001_foundation.sql) | *(none — untouched)* | `0` | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` |
| **M002** | [20261201000200_m002_config_and_audit.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000200_m002_config_and_audit.sql) | Lines `1037, 1040, 1043, 1046` | `4` | `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3` | `72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610` |
| **M003** | [20261201000300_m003_shift_domain.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000300_m003_shift_domain.sql) | *(none — untouched)* | `0` | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` |
| **M004** | [20261201000400_m004_shift_opening_and_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql) | Lines `456, 459, 462` | `3` | `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D` | `ABE1412D9DB0BB0282E56828B4E270630B6BF81E32EE72139E97474D285F7D3F` |
| **M005** | [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql) | Lines `953, 956, 959, 962` | `4` | `9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40` | `664F12C37B8596E69623A26C6555BEFE114EA50AB0625CF3CF78A949B1DC603D` |
| **M006** | [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql) | Lines `742, 745, 748, 751, 754` | `5` | `3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248` | `11720AD66785025DA2FF65A21C0995F0B2BCCD45AD5C1C3683E72668192A911E` |
| **M007** | [20261201000700_m007_dashboard_nozzles_history_reads.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql) | Lines `333, 336, 339` | `3` | `73D8877640B8C036F2499014C4FA0FE471CBC3C7294F53000800711F92DCE3B3` | `DD73A008F7F83A36FE71531DE3A5BB8FE5BFFBCAD0BB8F9D3AF9F319C5F7E7D6` |
| **M008** | [20261201000800_m008_authenticated_rpc_grants.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql) | Lines `291, 299` *(subsequently updated under scoped owner role-switch authorization)* | `2` → `3` `'public'` assertions | `464AE4C0D9FC516555FE74A8CA5430B8C385D8611AEFF03B2E6814A951EA7BE7` | `FC16193C262C97C525C7337033A3AF4C840F4E3E8585EC0041841B8F36D7B78D` → `06F035A6D2405523E08245D0F1B19002D45C3360C57D67E4FB130322B4BB7F6B` |

## 3. Validator, Regression Test, and Static Suite Updates

1. **Migration SHA256 Validators Updated (`scripts/`):**
   - [check-m002-m003.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m002-m003.mjs) (`M002` hash updated; `M003` unchanged)
   - [check-m004-opening.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m004-opening.mjs)
   - [check-m005-draft.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m005-draft.mjs)
   - [check-m006-review.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m006-review.mjs)
   - [check-m007-reads.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m007-reads.mjs)
   - [check-m008-grants.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m008-grants.mjs) (updated to verify M008 scoped `fuelshift_rpc_owner` role-switch ordering, M001 membership restoration, and `'service_role'`/`'public'` assertions; `74` statements)
2. **Unit Test Hashes & Regression Check Updated (`tests/unit/`):**
   - Updated expected hashes in [m3-opening.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m3-opening.test.ts), [m4-draft-reconciliation.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m4-draft-reconciliation.test.ts), [m5-review-approval.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m5-review-approval.test.ts), [m6-integration.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m6-integration.test.ts), and [m7-security-qa.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m7-security-qa.test.ts).
   - Added regression tests in [m7-security-qa.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m7-security-qa.test.ts) covering uppercase `'PUBLIC'` rejection and M008 scoped role-switch preconditions, restoration, rollback atomicity, and app-role isolation.
3. **Static Verification Executed After Final Source/Test Edits:**
   - All 7 migration validators (`check-m001-runner.mjs` through `check-m008-grants.mjs`): **PASS** (`pgsql-parser` grammar `180006`).
   - `npm.cmd test`: **29/29 PASS** (`0` fail, `0` skipped, `506.0315ms`).
   - `npm.cmd run lint` (`eslint src tests`): **PASS**.
   - `npm.cmd run typecheck` (`next typegen && tsc --noEmit`): **PASS**.
   - `npm.cmd run build` (`next build --webpack`, Next.js `16.4.6`): **PASS** (`44` `.next/static/*.js` bundles scanned clean).
