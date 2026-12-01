# FuelShift — M4 Draft, Sales Calculation & Reconciliation Implementation Report

- **Date:** 2026-12-02
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Base Commit Prior to M4:** `dd9f308` (`main`, matching `origin/main` at `https://github.com/Nobil-libon/FuelShift`)
- **Production Project (`myejcmouwulpsmwvbbcz`):** **Unchanged.** Only M001 (`20261201000100_m001_foundation.sql`) is deployed in production. M002–M005 have not been executed against any remote database.

## 1. Delivered Artifacts

| Artifact | Purpose | SHA256 / Verification |
| :--- | :--- | :--- |
| [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql) | M005 SQL helpers, preview RPCs, draft save RPC, and submission RPC | `9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40` (27 statements, `pgsql-parser` grammar `180006`) |
| [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts) | Strict fixed-scale decimal regex schemas, `ReadingInputDto`, `CollectionsInputDto`, `MeterPreviewDto`, `ReconciliationPreviewDto` | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [envelope.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/envelope.ts) | Shared fail-closed `parseRpcEnvelope` helper and `RpcCaller` interface | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [shift-opening.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-opening.ts) | Refactored to share `parseRpcEnvelope` from `./envelope` | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [shift-draft.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-draft.ts) | Validated callers: `callPreviewMeterSales`, `callPreviewReconciliation`, `callSaveShiftDraft`, `callSubmitShift` | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts) | Auth-gated server actions: `previewMeterSalesAction`, `previewReconciliationAction`, `saveShiftDraftAction`, `submitShiftAction` | `npm.cmd run lint`, `npm.cmd run typecheck` |
| [check-m005-draft.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m005-draft.mjs) | Automated AST/CLI-splitter, lock-order, ownership, and no-premature-grant validator | `node scripts/check-m005-draft.mjs` -> PASS |
| [m4-draft-reconciliation.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m4-draft-reconciliation.test.ts) | Exact arithmetic, rounding, threshold, draft/preview/submit lifecycle, and TypeScript contract tests | `npm.cmd test` -> 15/15 unit test cases pass |

## 2. Database Migration Integrity (M001–M005)

M001–M004 remain completely unmodified:

| Migration | Statements | Verified SHA256 | Remote Production Status |
| :--- | :--- | :--- | :--- |
| `20261201000100_m001_foundation.sql` | 39 | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | Applied (M1 only) |
| `20261201000200_m002_config_and_audit.sql` | 99 | `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3` | Not applied |
| `20261201000300_m003_shift_domain.sql` | 66 | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | Not applied |
| `20261201000400_m004_shift_opening_and_reads.sql` | 33 | `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D` | Not applied |
| `20261201000500_m005_shift_draft_reconciliation.sql` | 27 | `9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40` | Not applied |

## 3. SQL Architecture & Behavior Implemented in M005

### 3.1 Private Shared Helpers
1. `private.compute_reconciliation_summary(p_total_sales numeric, p_total_collections numeric, p_threshold numeric)` (`IMMUTABLE SECURITY DEFINER SET search_path = ''`):
   - Computes exact `NUMERIC(20,2)` values:
     - `discrepancy = total_collections - total_sales`
     - `shortage = GREATEST(-discrepancy, 0.00)`
     - `excess = GREATEST(discrepancy, 0.00)`
     - `flagged = abs(discrepancy) > threshold` (strict inequality; exact equality is **not** flagged).
2. `private.canonicalize_draft_payload(p_id uuid, p_expected_version integer, p_readings jsonb, p_collections jsonb)` (`IMMUTABLE SECURITY DEFINER SET search_path = ''`):
   - Validates payload shape, rejects unknown keys (`nozzle_id`, `closing`; `cash`, `upi`, `card`), duplicate `nozzle_id` entries, non-string values, invalid UUIDs, and non-conforming decimal strings via `private.parse_strict_decimal`.
   - Normalizes reading order (`ORDER BY nozzle_id ASC`) and decimal scale (`numeric(14,3)` closings, `numeric(14,2)` collections) before `private.mutation_requests` comparison so equivalent caller formatting (`100` vs `100.000`, or reordered nozzle arrays) hashes identically for idempotency replay checks.
3. `private.evaluate_shift_draft_bundle(p_shift public.shifts, p_readings jsonb, p_collections jsonb, p_require_collections boolean)` (`STABLE SECURITY DEFINER SET search_path = ''`):
   - Enforces full nozzle coverage (`jsonb_array_length(p_readings) = COUNT(*) FROM shift_readings`), forbids extra/foreign/duplicate nozzles, parses strict decimals (`<= 999999999.999` litres, `<= 999999999999.99` collections), rejects `closing < opening_reading`, computes per-nozzle `litres = closing - opening_reading` and `sales = round(litres * price_snapshot, 2)` (PostgreSQL exact `NUMERIC` round half away from zero), sums `total_litres` and `total_sales`, and when `p_require_collections = true`, computes explicit channel total and reconciliation summary against `p_shift.threshold_snapshot`.

### 3.2 Read-Only Preview RPCs (F-02 Compliance)
- `public.preview_meter_sales(p_id uuid, p_expected_version integer, p_readings jsonb)` (`STABLE`):
  - Returns `MeterPreviewDto` (`id`, `version`, `readings`, `total_litres`, `total_sales`) with no payment channels, discrepancy, shortage, excess, threshold, or flagged fields, and performs zero database writes, audit rows, or ledger entries.
- `public.preview_reconciliation(p_id uuid, p_expected_version integer, p_readings jsonb, p_collections jsonb)` (`STABLE`):
  - Reuses `private.evaluate_shift_draft_bundle` and returns `ReconciliationPreviewDto` including explicit `collections`, `total_collections`, `discrepancy`, `shortage`, `excess`, `threshold`, and `flagged`, using the shift's frozen `threshold_snapshot` with zero database writes.
- Both preview RPCs authenticate via the M001 JWT claim expression, verify `private.active_role() = 'ATTENDANT'`, return `NOT_FOUND` for missing or another attendant's shift, `INVALID_STATE` unless status is `OPEN` or `RETURNED`, and `STALE_VERSION` when `version <> p_expected_version`.

### 3.3 Draft Save & Shift Submission Mutations
- `public.save_shift_draft(p_request_id uuid, p_id uuid, p_expected_version integer, p_readings jsonb, p_collections jsonb)` (`VOLATILE`):
  - Acquires locks strictly in order: `system_settings (id=1)` -> active `ATTENDANT` check -> `private.canonicalize_draft_payload` + `private.mutation_requests` idempotency check -> `shifts (p_id)` -> `shift_readings ORDER BY nozzle_id ASC` -> `shift_collections`.
  - Requires complete readings bundle (`closing >= opening_reading`) and explicit `cash`, `upi`, `card` collection channels.
  - Updates `shift_readings.closing_reading`, upserts `shift_collections`, updates the parent `shifts` summary quartet (`total_sales`, `total_collections`, `discrepancy`, `is_discrepancy_flagged`), increments `version`, preserves `status` (`OPEN` or `RETURNED`) and any prior return review metadata, emits `READINGS_UPDATED` and `COLLECTIONS_UPDATED` audit log entries under the same `request_id` with monotonic `v_now`, and stores the exact `ShiftDetailDto` response in `private.mutation_requests`.
- `public.submit_shift(p_request_id uuid, p_id uuid, p_expected_version integer)` (`VOLATILE`):
  - Follows the identical `system_settings` -> role -> idempotency -> `shifts` -> `shift_readings` -> `shift_collections` lock hierarchy.
  - Requires every reading row to have non-null `closing_reading` and an existing `shift_collections` row (`INCOMPLETE_SHIFT` otherwise).
  - Recomputes the authoritative reconciliation summary from persisted `shift_readings.sales_amount`, `shift_collections.total_collection`, and `shifts.threshold_snapshot`.
  - Transitions `OPEN` / `RETURNED` -> `SUBMITTED`, sets `submitted_at = v_now`, clears `reviewed_at`, `reviewed_by`, and `review_remark` to `NULL`, increments `version`, writes `SHIFT_SUBMITTED` audit log entry, and records the `ShiftDetailDto` in `private.mutation_requests`.

## 4. Next.js / TypeScript Integration

- Fixed-scale string schemas in [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts) validate inputs and DTO outputs without using JS `Number` for currency or fuel readings.
- Server actions in [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts) enforce `getPublicConfig()` + `requireRole("ATTENDANT")` before delegating to strict Zod-validated RPC callers in [shift-draft.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-draft.ts).

## 5. Verification Coverage & Boundaries

| Category | Executed & Observed | Status |
| :--- | :--- | :--- |
| Static SQL AST & Contract Checks | `check-m001-runner.mjs`, `check-m002-m003.mjs`, `check-m004-opening.mjs`, `check-m005-draft.mjs` | Passed (0 errors) |
| Unit, Contract & Calculation Tests | `npm.cmd test` (`tsx --test tests/unit/*.test.ts`), `npm.cmd run lint`, `npm.cmd run typecheck` | Passed (`15/15` test cases, lint clean, tsc clean) |
| Simulated Lifecycle Tests | In-memory TypeScript state-machine & `NUMERIC` model in `tests/unit/m4-draft-reconciliation.test.ts` | Passed (simulated only; not a real PostgreSQL engine) |
| Live PostgreSQL Runtime Tests | Execution of `M002`–`M005`, generated columns, `FOR UPDATE` concurrency, `unique_active_shift` | **Unverified locally** (Docker unavailable; no disposable test DB) |
| Authenticated JWT/RLS Tests | Real Supabase Auth JWTs calling `myejcmouwulpsmwvbbcz` | **Blocked / Unverified** (M1B blocked; premature RPC grants intentionally absent) |
