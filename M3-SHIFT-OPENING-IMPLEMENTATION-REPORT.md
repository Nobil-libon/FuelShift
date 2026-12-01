# M3 Shift Opening Implementation Report

**Status: Implemented Locally & Statically Validated — Live Database Execution `UNVERIFIED` / Production Untouched**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production) — **unchanged; only M001 remains applied**
- **Baseline migrations preserved unchanged:**
  - `20261201000100_m001_foundation.sql` (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`)
  - `20261201000200_m002_config_and_audit.sql` (`62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3`)
  - `20261201000300_m003_shift_domain.sql` (`BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0`)

---

## 1. Status Separation

| Category | Scope |
| --- | --- |
| **Implemented** | `supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql` (SHA256 `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D`, 33 statements), `src/types/contracts.ts`, `src/lib/rpc/shift-opening.ts`, `src/features/shifts/actions.ts`, `scripts/check-m004-opening.mjs`, `tests/unit/m3-opening.test.ts`. |
| **Locally tested** | `pgsql-parser` (`180006`) + CLI `3.4.0` splitter/classifier on `20261201000400_m004_shift_opening_and_reads.sql`, SQL-language body parsing, lock-order & no-premature-grant assertions, TypeScript DTO/envelope validation, in-memory state-machine simulation (`npm test` `11/11`), `npm run lint`, `npm run typecheck`. |
| **Runtime-unverified** | Live PostgreSQL execution of `open_shift(uuid)`, `get_station_availability()`, `get_current_shift()`, and `private.resolve_nozzle_opening(uuid)`; real row-level locking (`FOR UPDATE`), `uq_shifts_one_unresolved` race behavior, trigger enforcement, and rollback on live PostgreSQL. |
| **Blocked** | Real-user authenticated JWT acceptance testing (`M1B` blocked on `guard_profile_mutation` + `ON DELETE RESTRICT`; Docker local DB unavailable; no disposable test Supabase instance). |

---

## 2. Database Components (`20261201000400_m004_shift_opening_and_reads.sql`)

### Private Helpers (`fuelshift_rpc_owner`, `SECURITY DEFINER SET search_path = ''`, ungranted)
- `private.iso_utc(timestamptz)` — formats timestamps in UTC ISO-8601 (`YYYY-MM-DD"T"HH24:MI:SS.US"Z"`).
- `private.shift_summary_dto(public.shifts)`, `private.reading_dto(public.shift_readings)`, `private.collection_dto(public.shift_collections)`, `private.shift_detail_dto(uuid)` — explicit JSONB DTO constructors serializing all `numeric` and `bigint` fields as fixed-scale decimal text strings (`readings` ordered deterministically by `nozzle_id ASC`).
- `private.resolve_nozzle_opening(p_nozzle_id uuid)` — queries `public.shift_readings` joined to `public.shifts` filtered strictly to `s.status = 'APPROVED'::public.status` ordered by `s.shift_number DESC LIMIT 1`. Fails closed with `OPEN|INTEGRITY_ERROR` if approved history exists with `closing_reading IS NULL`; falls back to `public.nozzles.initial_reading` only when no approved history exists for that nozzle.

### Public RPCs (defined & owned by `fuelshift_rpc_owner`; **no `GRANT EXECUTE` to app roles yet**)
1. **`public.open_shift(p_request_id uuid)`:**
   - Derives `v_actor_id` from trusted PostgREST JWT claim settings (`UNAUTHENTICATED` if null).
   - Acquires station singleton lock `public.system_settings WHERE id = 1 FOR UPDATE` first (`CONFIG_MISSING` if absent).
   - Verifies active `ATTENDANT` via `private.active_role()` (`FORBIDDEN` otherwise).
   - Rejects null or nil UUID (`INVALID_INPUT`).
   - Checks `private.mutation_requests` by `(actor_id, request_id)` — replays exact original `ShiftDetail` for `'open_shift'` with `{}` canonical input, or raises `IDEMPOTENCY_CONFLICT` if reused across another operation/payload.
   - Rejects any existing unresolved shift (`OPEN`, `SUBMITTED`, `RETURNED` -> `SHIFT_EXISTS` with generic message).
   - Locks active nozzles (`ORDER BY id ASC FOR UPDATE`) and enforces `1 <= active_count <= 100` (`NO_ACTIVE_NOZZLES` / `INTEGRITY_ERROR`).
   - Inserts `public.shifts` row (`OPEN`, `version = 1`, `threshold_snapshot`, monotonic `v_now`) and atomic `public.shift_readings` snapshots (`nozzle_code_snapshot`, `product_snapshot`, `opening_reading`, `closing_reading = NULL`, `price_snapshot`).
   - Appends `SHIFT_OPENED` audit log (`after_data = ShiftDetail`) and `private.mutation_requests` record in the same subtransaction; rolls back all writes on controlled or unexpected errors.
2. **`public.get_station_availability()`:**
   - Verifies caller JWT (`UNAUTHENTICATED`), `private.active_role()` (`FORBIDDEN`), and singleton existence (`CONFIG_MISSING`); returns `{available: boolean}` only without disclosing other-owner IDs or shift state.
3. **`public.get_current_shift()`:**
   - Verifies caller JWT and `private.active_role()`; returns `{shift: ShiftDetail}` for `MANAGER` (station unresolved shift) or `ATTENDANT` (only if `attendant_id = v_actor_id`), and `{shift: null}` when none exists or when owned by another attendant.

---

## 3. Application Layer Components
- `src/types/contracts.ts`: Zod DTO schemas (`ShiftSummary`, `Reading`, `Collections`, `ShiftDetail`, `Availability`, `CurrentShift`, `RpcResult`) enforcing strict decimal strings (no JS `Number` for money/litres/bigids) and non-nil request UUIDs.
- `src/lib/rpc/shift-opening.ts`: `callOpenShift`, `callGetStationAvailability`, `callGetCurrentShift` normalizing gateway/transport errors without leaking raw SQL errors.
- `src/features/shifts/actions.ts`: Server actions `openShiftAction`, `fetchStationAvailabilityAction`, `fetchCurrentShiftAction` enforcing `requireRole("ATTENDANT")` / `requireProfile()` independently of UI.
