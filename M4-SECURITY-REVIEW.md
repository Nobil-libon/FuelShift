# FuelShift — M4 Security Review

- **Date:** 2026-12-02
- **Scope:** [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql), [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts), [envelope.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/envelope.ts), [shift-draft.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-draft.ts), [shift-opening.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-opening.ts), [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts), [check-m005-draft.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m005-draft.mjs)
- **Production Database (`myejcmouwulpsmwvbbcz`):** **Unchanged.** Only M001 (`20261201000100_m001_foundation.sql`) is deployed in production.

## 1. Security Invariants Verified

### 1.1 Privilege Isolation & No Premature Exposure
- **Dedicated non-privileged owner:** All 7 new functions in M005 (`private.compute_reconciliation_summary`, `private.canonicalize_draft_payload`, `private.evaluate_shift_draft_bundle`, `public.preview_meter_sales`, `public.preview_reconciliation`, `public.save_shift_draft`, `public.submit_shift`) are altered to `OWNER TO fuelshift_rpc_owner` (`NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`, `NOSUPERUSER`) with `Option A` membership preserved (`postgres` holds `ADMIN TRUE, INHERIT FALSE, SET FALSE` granted by `supabase_admin`).
- **Fixed `search_path`:** Every new SQL function specifies `SECURITY DEFINER SET search_path = ''` and qualifies all objects with `pg_catalog.`, `private.`, or `public.`.
- **No `auth.uid()` / Auth schema coupling:** Every `public.*` function resolves caller identity exclusively via the M001 JWT `request.jwt.claim.sub` / `request.jwt.claims` expression and verifies active role via `private.active_role()`.
- **No premature application grants:** M005 runs `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;` immediately after creating every function and verifies via trailing `DO $$` assertions that `PUBLIC`, `anon`, and `authenticated` have zero `EXECUTE` privileges on any new RPC.

### 1.2 Authorization, Ownership & Anti-Enumeration
- **Strict role gate:** Both previews and both mutations require `v_actor_role = 'ATTENDANT'::public.role`. Managers, inactive profiles, and unauthenticated callers are rejected fail-closed (`UNAUTHENTICATED` / `FORBIDDEN`).
- **Attendant ownership check:** Lookups check `NOT FOUND OR v_shift.attendant_id <> v_actor_id` and return a uniform `NOT_FOUND` ("Shift not found") error to avoid leaking shift existence across attendants.
- **State & optimistic concurrency guards:** All four RPCs require status in `('OPEN', 'RETURNED')` and exact `v_shift.version = p_expected_version`. Manager-submitted (`SUBMITTED`) or finalized (`APPROVED`) shifts cannot be previewed via draft previews, saved, or re-submitted.

### 1.3 Concurrency, Lock Ordering & Idempotency
- **Deadlock-safe lock order:** Both `save_shift_draft` and `submit_shift` lock rows strictly in order:
  1. `public.system_settings (id = 1) FOR UPDATE`
  2. Active `ATTENDANT` role check (`private.active_role()`)
  3. Canonical input check + `private.mutation_requests` lookup (`actor_id, request_id`)
  4. Parent `public.shifts (id = p_id) FOR UPDATE`
  5. Child `public.shift_readings (shift_id = p_id) ORDER BY nozzle_id ASC FOR UPDATE`
  6. Child `public.shift_collections (shift_id = p_id) FOR UPDATE`
- **Canonical idempotency:** `save_shift_draft` calls `private.canonicalize_draft_payload` prior to looking up `(actor_id, request_id)` so syntactically equivalent decimal/order inputs replay safely while mismatched payloads or mismatched operation names trigger `IDEMPOTENCY_CONFLICT`. `submit_shift` binds `(id, expected_version)` identically.
- **Snapshot integrity:** Neither previews nor draft/submit mutations overwrite `nozzle_code_snapshot`, `product_snapshot`, `opening_reading`, `price_snapshot`, or `shifts.threshold_snapshot`.

### 1.4 Client / TypeScript Boundary Hardening
- [shift-draft.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-draft.ts) validates every parameter with strict Zod schemas (`nonNilUuidSchema`, `draftReadingsArraySchema`, `collectionsInputSchema`, positive integer `expectedVersion`) before calling `.rpc(...)`.
- [envelope.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/envelope.ts) parses every response through the target DTO schema and fails closed to `{ ok: false, code: "INTERNAL", message: "Unexpected server response." }` if malformed.
- [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts) gates every server action behind `getPublicConfig()` and `requireRole("ATTENDANT")` so unauthenticated or non-attendant Next.js callers cannot reach RPC invocation.

## 2. Static & Automated Security Checks

- `node scripts/check-m005-draft.mjs`: PASS (`27` statements, CLI 3.4.0 extended-query safe, no transaction control, explicit `search_path = ''`, zero float types, lock order verified, zero premature grants).
- Secret scan (`Select-String` across all new/modified M4 SQL, TypeScript, and script files): CLEAN (zero JWTs, service-role secrets, `PGPASSWORD`, connection strings, or private keys).
- Regression checks on M001–M004 static validators (`check-m001-runner.mjs`, `check-m002-m003.mjs`, `check-m004-opening.mjs`) and unit security tests (`tests/unit/*.test.ts`): All passed (`15/15`).

## 3. Residual Unverified Risks & Limitations

1. **PostgreSQL Runtime Execution Unverified:** M002–M005 SQL has not yet run on a real PostgreSQL 17 instance (Docker is unavailable locally and no disposable Supabase test project was created). Static AST checks cannot substitute for live SQL runtime execution of constraint triggers, `FOR UPDATE` contention, `serialization_failure`/`deadlock_detected` paths, and `shift_readings` generated column consistency.
2. **Authenticated JWT / RLS Runtime Unverified (M1B Blocked):** Real Supabase Auth JWT acceptance tests remain blocked/unverified, and application role `EXECUTE` grants on M004/M005 RPCs are intentionally withheld until the dedicated security-completion milestone.
3. **Production Deployment State:** Production project `myejcmouwulpsmwvbbcz` runs only M001; M002–M005 remain local repository migrations awaiting future preflight and controlled deployment.
