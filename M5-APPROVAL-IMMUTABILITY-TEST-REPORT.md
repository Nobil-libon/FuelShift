# FuelShift — M5 Approval, Immutability & Audit Test Report

- **Date:** 2026-12-02
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Migration Verified:** [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql) (`SHA256=3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248`)
- **M5 Commits:** `a73bb1c` (implementation), `81225ea` (tests)
- **Production Deployment Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.**

## 1. Validation Breakdown Across the Five Verification Categories

### Category 1: Static SQL / AST Validation (PASSED)
Executed with Supabase CLI 3.4.0 `sql-split.ts` + `migration-apply.ts` + `pgsql-parser` PostgreSQL 17 grammar (`180006`):
- `node scripts/check-m001-runner.mjs`: PASS (`39` statements, M001 hash unchanged).
- `node scripts/check-m002-m003.mjs`: PASS (M002 `99` statements, M003 `66` statements, hashes unchanged).
- `node scripts/check-m004-opening.mjs`: PASS (M004 `33` statements, hash unchanged).
- `node scripts/check-m005-draft.mjs`: PASS (M005 `27` statements, hash unchanged).
- `node scripts/check-m006-review.mjs`: PASS (`30` statements, SHA256 `3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248`, exact `system_settings -> active_role -> ledger -> shifts -> shift_readings -> shift_collections -> update -> audit -> ledger` sequence verified, read RPCs confirmed `STABLE` with zero `FOR UPDATE`/`INSERT`/`UPDATE`/`DELETE`, zero `auth.uid()`, zero dynamic `EXECUTE`, zero `FLOAT`/`REAL`/`DOUBLE`, zero premature `EXECUTE` grants).

### Category 2: Unit & Contract Tests, Lint & Typecheck (PASSED)
- `npm.cmd test` (`tsx --test tests/unit/*.test.ts`): **`19/19` passed, `0` failed, `0` skipped** (`474.5391ms`).
  - Covers TypeScript DTO schemas & RPC wrapper gates (`callGetManagerPendingReviews`, `callGetShiftDetail`, `callGetShiftAudit`, `callReturnShift`, `callApproveShift`, `loadManagerPendingReviews`, `loadManagerShiftReviewDetail`): rejects `limit` outside `1..50`, invalid/overflow `bigint` cursors, malformed UUIDs, nil `request_id`, empty/whitespace/`>500` remarks, and non-positive `expectedVersion` before RPC calls; enforces zero JS `Number` financial outputs and fail-closed `INTERNAL` mapping on malformed server envelopes.
- `npm.cmd run lint` (`eslint src tests`): PASS (`0` errors).
- `npm.cmd run typecheck` (`next typegen && tsc --noEmit`): PASS (`0` errors).
- Secret scan across all M5 SQL/TypeScript/script files: `SECRET_SCAN_CLEAN`.

### Category 3: In-Memory Lifecycle & Immutability Simulations (PASSED — Simulated Only)
Executed inside [m5-review-approval.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m5-review-approval.test.ts) using `SimulatedManagerReviewSystem` (explicitly NOT a live PostgreSQL database):
- **Review queue & detail:** Verifies `MANAGER` reads `SUBMITTED` shifts only (`OPEN`/`RETURNED`/`APPROVED` excluded), descending `shift_number` keyset pagination (`limit` + `next_cursor`), `ATTENDANT` `FORBIDDEN` denial, explicit `null` limit and malformed cursor `INVALID_INPUT`, zero audit/ledger mutation on read, `get_shift_detail` owner isolation, and `get_shift_audit` `APP`-only attendant scoping vs `MANAGER` full view.
- **Return workflow:** Verifies `MANAGER` returns `SUBMITTED` shift with trimmed 1–500 remark; rejects empty `""`, whitespace `"  \t\n "`, and 501-char remarks; denies `ATTENDANT`; preserves `attendant_id`, snapshots, readings, collections, and summary totals; allows draft edits ONLY by original attendant (`ATTENDANT_B` denied `NOT_FOUND`); verifies idempotent replay & `IDEMPOTENCY_CONFLICT` on remark change.
- **Approval workflow:** Verifies `MANAGER` approves valid `SUBMITTED` shift; rejects `ATTENDANT` (`FORBIDDEN`), `STALE_VERSION`, and tampered summary (`INTEGRITY_ERROR`); verifies recomputation from persisted child readings + collections + `threshold_snapshot`; records `reviewed_by`, `reviewed_at`, `review_remark`, and `SHIFT_APPROVED` audit; verifies idempotent replay and cross-operation `IDEMPOTENCY_CONFLICT`.
- **Immutability & Concurrency Race:** Verifies serialized `approve_shift` vs `return_shift` / `approve_shift` race resolution (`INVALID_STATE` for loser) and models M003 trigger refusals blocking post-approval shift updates, reading updates, collection updates, and draft saves.

### Category 4: Live PostgreSQL Runtime Tests (NOT EXECUTED LOCALLY)
- **Status:** **UNVERIFIED.** Live PostgreSQL runtime execution of `M002`–`M006` DDL/RPCs, generated column enforcement, trigger execution, transaction rollback under injected SQL errors, and multi-session `FOR UPDATE` locking could not run because Docker and a disposable PostgreSQL instance are unavailable.

### Category 5: Real Authenticated JWT / RLS Acceptance Tests (BLOCKED)
- **Status:** **BLOCKED / UNVERIFIED.** M1B authenticated JWT/RLS acceptance testing remains blocked, production `myejcmouwulpsmwvbbcz` retains M001 only, and application role `EXECUTE` grants on M004–M006 RPCs remain intentionally withheld until the final security-completion milestone.
