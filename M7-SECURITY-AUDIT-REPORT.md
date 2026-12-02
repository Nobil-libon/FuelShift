# FuelShift — M7 Complete Database & Application Security Audit Report

- **Date:** 2026-12-02
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Production Project (`myejcmouwulpsmwvbbcz`):** **Unchanged.** Only M001 (`20261201000100_m001_foundation.sql`) is deployed. M002–M008 are not deployed remotely.
- **M7 Commits Covered:** `5597f47` (M008 grants + Phase 8 UI/contract fixes), `684d5f7` (M7 security & QA tests)

## 1. Security Audit Verdict

**SOURCE-LEVEL AUDIT PASSED (WITH LOW OPERATIONAL HYGIENE FINDINGS & RUNTIME BLOCKERS).**  
Across all **20 public RPCs**, **25 private functions** (2 RLS helpers + 23 internal helpers/trigger guards), **8 tables**, and **15 Next.js routes**, **zero Critical or High security defects** were identified. Two Low operational hygiene findings in M002/M005 SQL error mapping and two UI/schema edge cases (fixed in `5597f47`) were documented cleanly.

## 2. Migration Integrity & Hash Verification (M001–M008)

| Migration | Statements | Verified SHA256 | Remote Status |
| :--- | :--- | :--- | :--- |
| `20261201000100_m001_foundation.sql` | 39 | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | Applied (M1 only) |
| `20261201000200_m002_config_and_audit.sql` | 99 | `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3` | Local only |
| `20261201000300_m003_shift_domain.sql` | 66 | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | Local only |
| `20261201000400_m004_shift_opening_and_reads.sql` | 33 | `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D` | Local only |
| `20261201000500_m005_shift_draft_reconciliation.sql` | 27 | `9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40` | Local only |
| `20261201000600_m006_manager_review_approval.sql` | 30 | `3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248` | Local only |
| `20261201000700_m007_dashboard_nozzles_history_reads.sql` | 15 | `73D8877640B8C036F2499014C4FA0FE471CBC3C7294F53000800711F92DCE3B3` | Local only |
| `20261201000800_m008_authenticated_rpc_grants.sql` | 69 | `464AE4C0D9FC516555FE74A8CA5430B8C385D8611AEFF03B2E6814A951EA7BE7` | Local only |

## 3. Critical Security Controls Audited

1. **Privilege & Ownership Isolation:** All 20 public RPCs and 25 private functions are owned by `fuelshift_rpc_owner` (`NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION`) with Option A single platform membership (`postgres` holding `ADMIN TRUE, INHERIT FALSE, SET FALSE` granted by `supabase_admin`). Zero tables/schemas are owned by `fuelshift_rpc_owner`.
2. **`search_path` & Dynamic SQL:** Every definer/invoker function across M001–M007 sets `SET search_path = ''`, fully qualifies `pg_catalog.` / `public.` / `private.`, contains zero `auth.uid()` dependencies, zero dynamic SQL `EXECUTE`, and zero `FLOAT`/`REAL`/`DOUBLE PRECISION` types.
3. **Authentication, Role & Ownership Gates:** Every public RPC validates JWT `request.jwt.claim.sub` / `request.jwt.claims` internally (`UNAUTHENTICATED`), verifies `is_active = true` via `private.active_role()` (`FORBIDDEN`), and restricts attendant mutations/reads via `attendant_id = v_actor_id` before status/version checks (returning uniform `NOT_FOUND` to block ID enumeration).
4. **Lock Ordering, Concurrency & Idempotency:** All 9 business mutations acquire `public.system_settings WHERE id = 1 FOR UPDATE` first, check `private.active_role()` before `private.mutation_requests`, and lock parent -> child rows in deterministic order (`nozzle_id ASC` / `id ASC`), rolling back all writes/audits/ledger rows on failure inside outer exception blocks.
5. **Approval Immutability & Audit Integrity:** Reuses M002/M003 BEFORE triggers (`guard_shifts_mutation`, `guard_shift_readings_mutation`, `guard_shift_collections_mutation`, `guard_shift_audit_logs_immutable`, `guard_shift_audit_logs_no_truncate`, `guard_mutation_requests_immutable`). Zero `DELETE` or `TRUNCATE` grants exist for any non-admin role.
6. **Next.js Application Boundary (Phase 7):** Verified `proxy.ts` (`Cache-Control: private, no-store, max-age=0` on `/`, `/login`, `/unauthorized`, `/attendant/:path*`, `/manager/:path*`), fail-closed `parseProfile` ignoring client metadata, Next.js 16 automatic server-action Origin CSRF enforcement, zero `.insert`/`.update`/`.delete`/`.upsert` table mutations, zero `service_role` usage, zero client-side financial arithmetic, and `44` generated `.next/static/*.js` bundles free of server secrets/SQL identifiers.

## 4. Security Findings by Severity

| Severity | Finding | Scope / Impact | Resolution / Status |
| :--- | :--- | :--- | :--- |
| **Critical / High** | **None identified** | Zero auth bypasses, SQL injection, RLS leaks, or secret exposures found in static/source audit. | Clean |
| **Medium (Fixed in Phase 8)** | `nozzlePatchSchema` in [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts) accepted `{ is_active: false, reactivation_verified: true }`, and reactivation modal allowed clicking confirm silently without ticking verification in [station-config-panel.tsx](file:///C:/Users/nobil/FuelShift/src/features/config/components/station-config-panel.tsx) (M002 SQL already rejected invalid payloads with `CFG|INVALID_INPUT`). | Client boundary allowed sending malformed reactivation patches and had confusing UX (`reactivation_verified` backticks shown in label). | **Fixed & Regression Tested (`5597f47`, `684d5f7`):** Added `.refine(...)` in `nozzlePatchSchema` requiring `is_active === true` when `reactivation_verified` is supplied; added `confirmDisabled={!reactivationDialog?.verified}` to [confirm-dialog.tsx](file:///C:/Users/nobil/FuelShift/src/components/shifts/confirm-dialog.tsx). |
| **Low (Hygiene / Non-blocking)** | M002 config RPCs (`set_threshold`, `change_price`, `create_nozzle`, `update_nozzle`) do not explicitly catch `serialization_failure`/`deadlock_detected` into `RETRYABLE` JSONB, and M005 `save_shift_draft` lacks pre-overflow `v_shift.version >= 2147483647` check (`VERSION_EXHAUSTED`). | Transactions remain safe and fail closed via PostgreSQL abort + Next.js `SAFE_FALLBACK_ERROR` (`INTERNAL`); unreachable under normal serialized operation. | Documented as Low operational hygiene; no modification of M002/M005 needed. |
| **Environment Blocker** | M1B live JWT/RLS acceptance & Docker PostgreSQL runtime execution could not execute locally. | Runtime database triggers, generated columns, and multi-session contention remain unverified dynamically. | Tracked in [M7-AUTH-RLS-ACCEPTANCE-PLAN.md](file:///C:/Users/nobil/FuelShift/M7-AUTH-RLS-ACCEPTANCE-PLAN.md) and [M7-DATABASE-VALIDATION-PLAN.md](file:///C:/Users/nobil/FuelShift/M7-DATABASE-VALIDATION-PLAN.md). |
