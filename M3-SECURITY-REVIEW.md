# M3 Security Review (`M004` Opening & Read Components)

**Review Verdict: Local Static Security Invariants `PASS` — Live Runtime & Authenticated JWT Verification `UNVERIFIED` / `BLOCKED`**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production) — **unchanged; only M001 deployed**

---

## 1. Status Separation

| Category | Scope |
| --- | --- |
| **Implemented** | `20261201000400_m004_shift_opening_and_reads.sql`, `src/types/contracts.ts`, `src/lib/rpc/shift-opening.ts`, `src/features/shifts/actions.ts`. |
| **Locally validated** | Static AST/order assertions in `scripts/check-m004-opening.mjs` and `tests/unit/m3-opening.test.ts` confirming M001–M003 immutability, empty `search_path`, `fuelshift_rpc_owner` ownership, zero `auth.uid()`, zero dynamic SQL, zero float types, station-first lock ordering, and zero premature `GRANT EXECUTE`. |
| **Runtime-unverified** | Live PostgreSQL execution of `open_shift`, `get_station_availability`, `get_current_shift`, and live RLS/lock serialization. |
| **Blocked** | Real-user authenticated JWT acceptance & multi-session concurrency testing (`M1B` blocked; Docker unavailable; no disposable Supabase test project). |

---

## 2. Security Controls Verified in Source

1. **M001–M003 Preservation:** All three prior migrations retain identical SHA256 checksums; M004 opening closes with Option A membership (`count = 1`, `postgres` via `supabase_admin`, `ADMIN=true`, `SET=false`, `INHERIT=false`), `0` outgoing owner memberships, and `0` permanent `CREATE` privileges on `public`/`private`.
2. **`SECURITY DEFINER` & Fixed Empty `search_path`:** All 9 functions (`iso_utc`, `shift_summary_dto`, `reading_dto`, `collection_dto`, `shift_detail_dto`, `resolve_nozzle_opening`, `open_shift`, `get_station_availability`, `get_current_shift`) use `SECURITY DEFINER SET search_path = ''` with fully schema-qualified references and zero dynamic SQL `EXECUTE`.
3. **No Premature Exposure:** Every function in `20261201000400_m004_shift_opening_and_reads.sql` has `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role;` and **zero** `GRANT EXECUTE` statements (`GRANT EXECUTE` across the complete 20-RPC surface awaits final M004 completion and isolated verification).
4. **Caller-Derived Identity & Role Gates:** Caller UUID comes solely from the M001-verified PostgREST JWT settings expression (`0` `auth.uid()` references); `private.active_role()` enforces active `ATTENDANT` on `open_shift` and active `ATTENDANT`/`MANAGER` on `get_station_availability` and `get_current_shift`.
5. **No Cross-Attendant Data Leakage:** `get_station_availability()` exposes only `{available: bool}`; `get_current_shift()` returns `{shift: null}` when another attendant owns the active unresolved shift; `open_shift()` returns a generic `SHIFT_EXISTS` message without disclosing owner identity.
6. **Station-First Lock Order & Idempotency:** `open_shift` locks `public.system_settings WHERE id = 1 FOR UPDATE` -> verifies `private.active_role()` -> validates `p_request_id` -> checks `private.mutation_requests` -> checks unresolved shift -> locks active nozzles `ORDER BY id ASC FOR UPDATE` -> inserts shift, readings, audit log, and ledger inside one rollback-protected subtransaction.
7. **Application Wrapper Hygiene:** `src/lib/rpc/shift-opening.ts` validates inputs (`nonNilUuidSchema`) and strictly parses outputs (`shiftDetailSchema`, `availabilitySchema`, `currentShiftSchema`) with decimal strings only (`no JS Number` for financial values) and never forwards raw PostgreSQL errors.
