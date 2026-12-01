# FuelShift — M5 Security Review

- **Date:** 2026-12-02
- **Scope:** [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql), [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts), [shift-review.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-review.ts), [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts), [check-m006-review.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m006-review.mjs)
- **M5 Commits Covered:** `a73bb1c` (implementation), `81225ea` (tests)
- **Production Deployment Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.**

## 1. Security Invariants Verified

### 1.1 Privilege Isolation & No Premature Application Grants
- All 8 functions in M006 (`private.parse_positive_bigid`, `private.parse_review_remark`, `private.audit_dto`, `public.get_manager_pending_reviews`, `public.get_shift_detail`, `public.get_shift_audit`, `public.return_shift`, `public.approve_shift`) run `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;` immediately on creation before transferring ownership to `fuelshift_rpc_owner`.
- `fuelshift_rpc_owner` remains `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION` with Option A single membership (`postgres` granted `ADMIN TRUE, INHERIT FALSE, SET FALSE` by `supabase_admin`).
- **Zero premature `EXECUTE` grants** exist in M006 (verified statically by `check-m006-review.mjs` and SQL trailing `DO $$` `has_function_privilege` assertions).
- **Zero direct write grants** added (`authenticated` remains `SELECT`-only via RLS; `anon` and `service_role` receive zero table/function privileges).

### 1.2 Authentication, Role Enforcement & Search Path Hardening
- Every function uses `SECURITY DEFINER SET search_path = ''` and qualifies every identifier (`pg_catalog.`, `public.`, `private.`).
- Zero `auth.uid()` runtime calls and zero dynamic SQL `EXECUTE` statements appear anywhere in M006.
- JWT identity is read via the M001 claim expression (`request.jwt.claim.sub` / `request.jwt.claims -> 'sub'`) and validated against active profile roles (`private.active_role()`).
- Both read and write manager endpoints strictly require `private.active_role() = 'MANAGER'::public.role`. Attendant calls to `get_shift_detail` and `get_shift_audit` enforce ownership (`attendant_id = v_actor_id`), return uniform `NOT_FOUND` for unauthorized/missing IDs, and restrict attendant audit visibility to `actor_kind = 'APP'` events without `operator_ref`.

### 1.3 Financial Integrity, Lock Ordering & Immutability Reuse
- `return_shift` and `approve_shift` acquire `public.system_settings (id=1) FOR UPDATE` before role verification, canonical input/remark normalization, `private.mutation_requests` replay check, `public.shifts FOR UPDATE`, ordered `public.shift_readings ORDER BY nozzle_id ASC FOR UPDATE`, and `public.shift_collections FOR UPDATE`.
- `approve_shift` ignores any client-supplied totals and recalculates `litres_sold`, per-nozzle `sales_amount`, `total_sales`, channel sums, `discrepancy`, and `flagged` (`abs(discrepancy) > threshold_snapshot`) directly from persisted child rows before allowing `SUBMITTED -> APPROVED`. Any discrepancy or missing/incomplete child record aborts cleanly with `INCOMPLETE_SHIFT` or `INTEGRITY_ERROR`.
- Existing M002/M003 BEFORE triggers (`guard_shifts_mutation`, `guard_shift_readings_mutation`, `guard_shift_collections_mutation`, `guard_shift_audit_logs_immutable`, `guard_shift_audit_logs_no_truncate`, `guard_mutation_requests_immutable`) enforce permanent terminal immutability on `APPROVED` shifts and append-only audit/ledger protection without trigger duplication.

### 1.4 TypeScript Boundary Security
- Server actions in [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts) verify `getPublicConfig()` and `requireRole("MANAGER")` (or `requireProfile()` for dual-role `fetchShiftDetailAction`/`fetchShiftAuditAction`).
- Attendant/reviewer display enrichment in [shift-review.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-review.ts) selects only `id, full_name, role, is_active` from `public.profiles` (zero auth metadata, emails, or financial numerics) and degrades gracefully if absent.
- Secret scan across all M5 artifacts returned `SECRET_SCAN_CLEAN`.

## 2. Residual Blockers & Unverified Areas

1. **No Live PostgreSQL Execution:** Because Docker and a disposable test DB are unavailable locally, live execution of M002–M006 triggers, RLS policies, generated columns, and concurrent multi-connection locks remains unverified at runtime.
2. **M1B Auth/RLS Acceptance Blocked:** Real Supabase Auth JWT acceptance tests remain unverified, and final application role `EXECUTE` grants belong to the later security-completion milestone.
3. **Production Untouched:** Production `myejcmouwulpsmwvbbcz` hosts M001 only.
