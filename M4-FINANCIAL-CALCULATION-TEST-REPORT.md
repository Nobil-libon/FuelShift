# FuelShift — M4 Financial Calculation & Draft Lifecycle Test Report

- **Date:** 2026-12-02
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Migration Under Test:** [20261201000500_m005_shift_draft_reconciliation.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql) (`SHA256=9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40`)

## 1. Executive Summary & Test Categorization

All automated checks configured in the repository executed and passed after the final edit:

1. **Static SQL Validation (PostgreSQL 17 AST via `pgsql-parser` grammar `180006` + CLI 3.4.0 splitter):**
   - `node scripts/check-m001-runner.mjs`: PASS (`39` M001 statements, verified unmodified).
   - `node scripts/check-m002-m003.mjs`: PASS (M002 `99` statements, M003 `66` statements, verified unmodified).
   - `node scripts/check-m004-opening.mjs`: PASS (M004 `33` statements, verified unmodified).
   - `node scripts/check-m005-draft.mjs`: PASS (`27` statements parsed, exact lock order, canonical JSON keys, no premature grants, zero float/double precision types).
2. **TypeScript Contract & Build Checks:**
   - `npm.cmd run lint` (`eslint src tests`): PASS (`0` errors/warnings).
   - `npm.cmd run typecheck` (`next typegen && tsc --noEmit`): PASS (`0` errors).
3. **Unit & Exact-Decimal Model Tests (`npm.cmd test` -> `15/15` test cases passed, `0` skipped):**
   - Includes 4 new M4 test cases in [m4-draft-reconciliation.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m4-draft-reconciliation.test.ts) plus all 11 prior M1–M3 test cases (`0` regressions).
4. **Simulated / In-Memory Lifecycle Tests:**
   - Implemented inside [m4-draft-reconciliation.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m4-draft-reconciliation.test.ts) using exact `BigInt` fixed-point scaling (10^-3 litres, 10^-2 currency, 10^-5 intermediate product) matching PostgreSQL `NUMERIC` rules. Explicitly noted as **in-memory simulation**, not a live PostgreSQL database execution.
5. **Unverified Runtime & Blocked Acceptance Tests:**
   - **Live PostgreSQL runtime execution** of `preview_meter_sales`, `preview_reconciliation`, `save_shift_draft`, and `submit_shift` (including real `FOR UPDATE` contention, generated columns, and constraint checks) is **unverified locally** because Docker is unavailable and no disposable PostgreSQL database exists.
   - **Authenticated JWT/RLS acceptance testing** remains **blocked/unverified** (M1B blocked; production `myejcmouwulpsmwvbbcz` only has M001 and must not be mutated).

## 2. Verified Financial & Reconciliation Test Matrix

### 2.1 Exact Decimal Arithmetic & Per-Nozzle Rounding (`BigInt` fixed-point model)
- **Zero floating-point usage:** Zero `Number()` or float literals used for financial or meter values in SQL (`NUMERIC` / `numeric(14,3)` / `numeric(20,2)`) or TypeScript (`BigInt` test oracle + fixed-scale decimal regex strings).
- **Per-nozzle rounding before summation & ties away from zero (`PostgreSQL NUMERIC` behavior):**
  - Example case verified in test: Nozzle A (`0.005 L * 1.00 = 0.005` -> rounds half away from zero to `0.01`), Nozzle B (`0.005 L * 1.00 = 0.005` -> rounds to `0.01`) -> `total_sales = "0.02"` (NOT `"0.01"` from post-sum rounding).
  - Additional half-way tie verified: `0.001 L * 25.00 = 0.025` -> rounds to `"0.03"`; `0.001 L * 15.00 = 0.015` -> rounds to `"0.02"` (proving ties away from zero rather than banker's half-to-even).
- **Large realistic values without precision loss:**
  - Verified closing reading `"999999999.999"` vs opening `"999999990.000"` (`9.999 L` at price `"105.75"`) -> `"1057.39"` without rounding drift or JS IEEE-754 mantissa overflow.

### 2.2 Discrepancy, Shortage, Excess & Strict Threshold Boundaries
Implemented identically in SQL (`private.compute_reconciliation_summary`) and verified in tests:
- `discrepancy = total_collections - total_sales`
- `shortage = GREATEST(-discrepancy, 0.00)`
- `excess = GREATEST(discrepancy, 0.00)`
- `flagged = abs(discrepancy) > threshold`

Verified boundary scenarios (`threshold = "50.00"`, `total_sales = "1000.00"`):

| Total Collections | Discrepancy | Shortage | Excess | Flagged |
| :--- | :--- | :--- | :--- | :--- |
| `"1000.00"` | `"0.00"` | `"0.00"` | `"0.00"` | `false` |
| `"950.00"` | `"-50.00"` | `"50.00"` | `"0.00"` | `false` (exact equality is NOT flagged) |
| `"949.99"` | `"-50.01"` | `"50.01"` | `"0.00"` | `true` (strictly greater than threshold) |
| `"1050.00"` | `"50.00"` | `"0.00"` | `"50.00"` | `false` (exact equality is NOT flagged) |
| `"1050.01"` | `"50.01"` | `"0.00"` | `"50.01"` | `true` (strictly greater than threshold) |

### 2.3 Preview Isolation, Draft Save & Submission Lifecycle (Simulated Model)
- **Preview isolation:** `preview_meter_sales` omits all collection/reconciliation/flag fields (F-02); `preview_reconciliation` uses frozen `shifts.threshold_snapshot` even if `system_settings.discrepancy_threshold` later changes; neither writes DB rows, audit logs, `mutation_requests`, or bumps `version`.
- **Snapshot immutability:** Changing `nozzles.price_per_litre` or `system_settings.discrepancy_threshold` after `open_shift` does not alter `shift_readings.price_snapshot` or `shifts.threshold_snapshot`.
- **Validation rejections:** `closing < opening`, extra/missing/duplicate nozzles, negative/malformed channels, partial collection object missing a channel, foreign attendant (`NOT_FOUND`), wrong `expected_version` (`STALE_VERSION`), non-editable `SUBMITTED` shift (`INVALID_STATE`), and incomplete submit before draft save (`INCOMPLETE_SHIFT`).
- **Draft idempotency & conflict detection:** Canonical payload normalization handles reordered nozzle arrays and equivalent decimal scale (`101.5` vs `101.500`), replaying identical cached response without bumping version or emitting duplicate audits; reusing `request_id` with different payload or `operation` raises `IDEMPOTENCY_CONFLICT`.
- **RETURNED -> save_shift_draft -> submit_shift lifecycle:**
  - `save_shift_draft` bumps `version`, persists closings + explicit collections, keeps `status = 'RETURNED'` and prior `reviewed_at` / `reviewed_by` / `review_remark` intact, and writes both `READINGS_UPDATED` and `COLLECTIONS_UPDATED` audit entries under the same `request_id`.
  - `submit_shift` transitions `RETURNED` -> `SUBMITTED`, sets `submitted_at`, clears `reviewed_at` / `reviewed_by` / `review_remark` to `NULL`, bumps `version`, and emits `SHIFT_SUBMITTED`.
  - Subsequent `preview_*`, `save_shift_draft`, and `submit_shift` calls on the `SUBMITTED` shift fail with `INVALID_STATE`.

### 2.4 TypeScript Contract & RPC Wrapper Tests ([shift-draft.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-draft.ts))
- Verified `callPreviewMeterSales`, `callPreviewReconciliation`, `callSaveShiftDraft`, and `callSubmitShift` accept strict valid decimal strings, reject scientific notation / negative signs / trailing spaces / >3 reading decimals / >2 money decimals / extra fields / duplicate nozzle IDs / nil `request_id` before reaching Supabase, fail closed with `INTERNAL` when an RPC returns an invalid DTO envelope, and preserve backend error envelopes.

## 3. Observed Latest Test Run Summary

Ran via `npm.cmd test` after final edits to `tests/unit/m4-draft-reconciliation.test.ts`:
- `tests 15` | `pass 15` | `fail 0` | `cancelled 0` | `skipped 0` | `todo 0` (`duration_ms 3332.9965`).
