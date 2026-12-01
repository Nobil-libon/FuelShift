# FuelShift — M5 Manager Review, Approval & Audit Implementation Report

- **Date:** 2026-12-02
- **Workspace:** `C:\Users\nobil\FuelShift`
- **GitHub:** `https://github.com/Nobil-libon/FuelShift` (`main`)
- **M5 Commits Included at Report Authoring:** `a73bb1c` (implementation), `81225ea` (tests), preceded by M4 `6443ec4`
- **Production Deployment Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.** (`myejcmouwulpsmwvbbcz` runs only `20261201000100_m001_foundation.sql`; M002–M006 remain local repository migrations awaiting controlled deployment.)

## 1. Delivered Files Created & Modified

| File | Role in M5 | Verification / Hash |
| :--- | :--- | :--- |
| [20261201000600_m006_manager_review_approval.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000600_m006_manager_review_approval.sql) | M006 SQL helpers, review queue, detail read, audit read, `return_shift`, and `approve_shift` | `SHA256=3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248`, `30` statements, grammar `180006` |
| [contracts.ts](file:///C:/Users/nobil/FuelShift/src/types/contracts.ts) | Added `positiveBigIdCursorSchema`, `pageLimitSchema`, `reviewRemarkSchema`, `auditSchema`, `pendingReviewsPageSchema`, `shiftAuditPageSchema`, `attendantDisplaySchema`, `managerPendingReviewsSchema`, `managerShiftReviewDetailSchema` | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [shift-review.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-review.ts) | Typed RPC wrappers & read composition loaders | `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` |
| [actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts) | Auth-gated Next.js server actions for review queue, detail, audit, return, and approval | `npm.cmd run lint`, `npm.cmd run typecheck` |
| [check-m006-review.mjs](file:///C:/Users/nobil/FuelShift/scripts/check-m006-review.mjs) | Automated CLI-splitter + PG17 AST + lock-order + zero-grant validator | `node scripts/check-m006-review.mjs` -> PASS |
| [m5-review-approval.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m5-review-approval.test.ts) | Static checks, in-memory review/approval/immutability simulations, and TS wrapper tests | `npm.cmd test` -> 19/19 total cases pass |

## 2. Migration Sequence & Hash Integrity (M001–M006)

| Migration | Statements | Verified SHA256 | Remote Status (`myejcmouwulpsmwvbbcz`) |
| :--- | :--- | :--- | :--- |
| `20261201000100_m001_foundation.sql` | 39 | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | Applied (M1 only) |
| `20261201000200_m002_config_and_audit.sql` | 99 | `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3` | Not applied |
| `20261201000300_m003_shift_domain.sql` | 66 | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | Not applied |
| `20261201000400_m004_shift_opening_and_reads.sql` | 33 | `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D` | Not applied |
| `20261201000500_m005_shift_draft_reconciliation.sql` | 27 | `9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40` | Not applied |
| `20261201000600_m006_manager_review_approval.sql` | 30 | `3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248` | Not applied |

## 3. SQL RPC Signatures & Private Helpers Added in M006

### 3.1 Private Helpers (`fuelshift_rpc_owner`, `SECURITY DEFINER SET search_path = ''`)
- `private.parse_positive_bigid(p_raw text) RETURNS bigint` — rejects whitespace, leading zeros, >19 digits, or values outside `1..9223372036854775807`.
- `private.parse_review_remark(p_raw text) RETURNS text` — trims ASCII whitespace ends (`E' \t\r\n\f\v'`), rejects blank/whitespace-only or length >500.
- `private.audit_dto(p_row public.shift_audit_logs) RETURNS jsonb` — canonical 13-field `Audit` JSON serializer with string `id` (`bigid`) and UTC `created_at`.

### 3.2 Architecture-Defined Read RPCs (`STABLE`, lock-free, zero writes)
- `public.get_manager_pending_reviews(p_before_shift_number text DEFAULT NULL, p_limit integer DEFAULT 20) RETURNS jsonb`
  - `MANAGER` only (`UNAUTHENTICATED` / `FORBIDDEN`). Rejects explicit `NULL` or out-of-range `p_limit` (`1..50`) and invalid cursors (`INVALID_INPUT`).
  - Queries `status = 'SUBMITTED'` only (excludes `OPEN`, `RETURNED`, `APPROVED`), ordered by `shift_number DESC`, keyset paginated via `limit + 1` returning `{ items: ShiftSummary[], next_cursor: bigid | null }`.
- `public.get_shift_detail(p_id uuid) RETURNS jsonb`
  - `MANAGER` can read any shift; `ATTENDANT` can read only own shifts (`NOT_FOUND` for missing or foreign attendant's shift). Returns `ShiftDetail` via `private.shift_detail_dto(p_id)`.
- `public.get_shift_audit(p_shift_id uuid DEFAULT NULL, p_before_audit_id text DEFAULT NULL, p_limit integer DEFAULT 20) RETURNS jsonb`
  - `MANAGER` reads all events or filters by an existing shift; `ATTENDANT` must supply own non-null `p_shift_id` (`INVALID_INPUT` if null, `NOT_FOUND` if missing/foreign) and sees only `actor_kind = 'APP'` events. Ordered by `id DESC` with `limit + 1` keyset pagination returning `{ items: Audit[], next_cursor: bigid | null }`.

### 3.3 Architecture-Defined Review & Approval Mutation RPCs (`VOLATILE`)
- `public.return_shift(p_request_id uuid, p_id uuid, p_expected_version integer, p_remark text) RETURNS jsonb`
- `public.approve_shift(p_request_id uuid, p_id uuid, p_expected_version integer, p_remark text) RETURNS jsonb`

## 4. Lifecycle Transitions, Immutability, Audit & Idempotency Behavior

- **Transitions Implemented:**
  - `SUBMITTED -> RETURNED` (`return_shift`): active `MANAGER`, valid non-blank 1–500 char remark, locks `system_settings (id=1)` -> checks active `MANAGER` -> checks canonical `mutation_requests` -> locks `shifts` -> locks `shift_readings ORDER BY nozzle_id ASC` -> locks `shift_collections`. Records `reviewed_at`, `reviewed_by`, `review_remark`, increments `version` (checking `< 2147483647` / `VERSION_EXHAUSTED`), preserves `attendant_id`, `submitted_at`, opening snapshots, readings, collections, and financial totals. Returned shifts remain editable solely by their original `attendant_id` via M005 (`save_shift_draft` / `submit_shift`).
  - `SUBMITTED -> APPROVED` (`approve_shift`): active `MANAGER`, valid remark, same lock hierarchy. Independently recalculates per-nozzle `litres_sold` & `sales_amount` (`round(..., 2)`), `total_sales`, channel sum, `total_collections`, `discrepancy`, and `abs(discrepancy) > threshold_snapshot`, asserting exact equality with persisted rows (`INCOMPLETE_SHIFT` / `INTEGRITY_ERROR` if missing or mismatched — never trusts client totals or performs silent repair). Transitions to permanent terminal `APPROVED`, updates review metadata and `version`, releasing the single-unresolved-shift slot in `uq_shifts_one_unresolved` at commit.
- **Immutability Enforcement:** Reuses M002/M003 guards without trigger duplication: `guard_shifts_mutation` (blocks any update/delete on `APPROVED`, enforces metadata & financial summary integrity), `guard_shift_readings_mutation` and `guard_shift_collections_mutation` (require parent shift status in `OPEN`/`RETURNED`), `guard_shift_audit_logs_immutable` / `guard_shift_audit_logs_no_truncate`, and `guard_mutation_requests_immutable`.
- **Audit & Idempotency:** Each commit writes `SHIFT_RETURNED` or `SHIFT_APPROVED` (`before_data` = `ShiftSummary`, `after_data` = `ShiftSummary`, `remark`, DB timestamp `v_now`) and records `(actor_id, request_id, operation, canonical_input, response)` in `private.mutation_requests`. Matching replay returns stored `ShiftDetail` without extra audit/writes; conflicting payload or operation fails `IDEMPOTENCY_CONFLICT`. Failures inside the protected `BEGIN ... EXCEPTION` block roll back all writes before returning a safe error envelope.

## 5. TypeScript Contracts & Actions

- **Wrappers ([shift-review.ts](file:///C:/Users/nobil/FuelShift/src/lib/rpc/shift-review.ts)):** `callGetManagerPendingReviews`, `callGetShiftDetail`, `callGetShiftAudit`, `callReturnShift`, `callApproveShift`, `loadProfileDisplayMap`, `loadManagerPendingReviews`, `loadManagerShiftReviewDetail`.
- **Server Actions ([actions.ts](file:///C:/Users/nobil/FuelShift/src/features/shifts/actions.ts)):** `fetchManagerPendingReviewsAction` (`MANAGER`), `fetchManagerShiftReviewDetailAction` (`MANAGER`, composing `get_shift_detail` + `get_shift_audit` + permitted `public.profiles` `id, full_name, role, is_active` lookup via `toProfileQueryClient`), `fetchShiftDetailAction` (`requireProfile()`), `fetchShiftAuditAction` (`requireProfile()`), `returnShiftAction` (`MANAGER`), `approveShiftAction` (`MANAGER`).

## 6. Remaining Blockers

1. **Docker / Disposable PostgreSQL Unavailable Locally:** M002–M006 SQL has not executed on a live PostgreSQL server (static AST/splitter verification only).
2. **M1B Authenticated JWT/RLS Acceptance Blocked:** Live Supabase Auth JWT acceptance tests remain blocked/unverified; application `EXECUTE` grants on M004–M006 RPCs remain intentionally withheld until the security-completion milestone.
