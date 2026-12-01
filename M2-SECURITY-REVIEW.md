# M2 Security Review (`M002` & `M003`)

**Review Verdict: Local Static Security Invariants `PASS` — Runtime/Hosted Verification `UNVERIFIED` / `BLOCKED`**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Scope:** `20261201000200_m002_config_and_audit.sql` and `20261201000300_m003_shift_domain.sql` (M001 `20261201000100_m001_foundation.sql` verified unchanged at SHA256 `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`).

---

## 1. Status Matrix

| Category | Scope |
| --- | --- |
| **Implemented** | Dedicated `fuelshift_rpc_owner` ownership, empty `search_path`, JWT claim expression (zero `auth.uid()`), `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 7 new/supporting tables, column-scoped owner grants, zero direct app writes, append-only audit/ledger `BEFORE TRUNCATE` & row guards, ungranted M002 config RPCs. |
| **Locally validated** | Static AST/regex assertions in `scripts/check-m002-m003.mjs` and `tests/unit/m002-m003.test.ts` confirming revocations, ownership transfer order, zero dynamic SQL `EXECUTE`, zero floating-point types, zero `auth.uid()` dependencies, and zero premature `GRANT EXECUTE` on config/business RPCs. |
| **Database execution verified** | **None for M002/M003.** Production database `myejcmouwulpsmwvbbcz` was not modified. |
| **Not tested** | Live PostgreSQL RLS evaluation, live trigger rejection under isolated harness (`T19`, `T31`), and live privilege tests against `anon`/`authenticated`/`service_role`. |
| **Blocked** | Real-user JWT acceptance testing (`M1B` blocked before creating test users; no disposable test Supabase instance or local Docker engine). |
| **Pending production approval** | Remote execution of M002 and M003 (must remain separate from M004 public exposure until M004 is reviewed and tested). |

---

## 2. M001 Invariant Preservation

1. **M001 untouched:** `20261201000100_m001_foundation.sql` was not edited or replaced.
2. **Option A owner model preserved:** Both M002 and M003 use temporary `GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres` and temporary schema `CREATE` only to transfer function ownership, then revoke both and assert `count(*) = 1` incoming membership (`postgres` via `supabase_admin`, `ADMIN=true`, `SET=false`, `INHERIT=false`), `0` outgoing memberships, and `0` permanent `CREATE` rights on `public`/`private`.
3. **No `auth` schema dependency:** All caller identity resolutions (`shift_audit_logs_owner_insert`, `mutation_requests_owner_insert`, `set_threshold`, `change_price`, `create_nozzle`, `update_nozzle`, `private.can_read_shift`, `shifts_authenticated_read`, `private.guard_shift_collections_mutation`) use the M001-verified `pg_catalog.current_setting(...)` JWT expression, requiring zero `auth` schema grants to `fuelshift_rpc_owner`.
4. **Empty fixed `search_path`:** All 10 functions in M002 and all 5 functions in M003 specify `SET search_path = ''` with explicit `pg_catalog.` / `public.` / `private.` qualification.

---

## 3. Table ACL, RLS & Premature-Exposure Assessment

| Table | `ENABLE` & `FORCE RLS` | `anon` / `PUBLIC` / `service_role` | `authenticated` | `fuelshift_rpc_owner` |
| --- | --- | --- | --- | --- |
| `public.system_settings` | Yes | Revoked (`NONE`) | `SELECT` (active caller policy) | `SELECT`, column-scoped `UPDATE (discrepancy_threshold, updated_by, updated_at)` |
| `public.nozzles` | Yes | Revoked (`NONE`) | `SELECT` (active only for Attendant; all for Manager) | `SELECT`, `INSERT` (explicit columns), `UPDATE (code, product, initial_reading, is_active, price_per_litre, updated_at)` |
| `public.shift_audit_logs` | Yes | Revoked (`NONE`) | `SELECT` (Manager all; Attendant own shift `APP` events once M003 applied) | `SELECT`, `INSERT` (explicit columns; policy enforces `actor_kind = 'APP'`, `operator_ref IS NULL`, `actor_id = caller JWT`) |
| `private.mutation_requests` | Yes | Revoked (`NONE`) | Revoked (`NONE`; schema unexposed) | `SELECT`, `INSERT` (explicit columns; policy enforces `actor_id = caller JWT`) |
| `public.shifts` | Yes | Revoked (`NONE`) | `SELECT` (Manager all; Attendant own shifts) | `SELECT`, `INSERT` (initial columns), `UPDATE` (lifecycle/summary columns) |
| `public.shift_readings` | Yes | Revoked (`NONE`) | `SELECT` via `private.can_read_shift(shift_id)` | `SELECT`, `INSERT` (snapshot columns), `UPDATE (closing_reading, updated_at)` |
| `public.shift_collections` | Yes | Revoked (`NONE`) | `SELECT` via `private.can_read_shift(shift_id)` | `SELECT`, `INSERT`, `UPDATE (cash, upi, card, updated_by, updated_at)` |

- **No premature business RPC exposure:** M002 configuration RPCs (`set_threshold`, `change_price`, `create_nozzle`, `update_nozzle`) have `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` and **zero** `GRANT EXECUTE` statements. No M004 shift lifecycle, preview, or read RPCs exist yet in M002 or M003.
- **No dynamic SQL or float arithmetic:** All PL/pgSQL bodies use static SQL only (`0` `EXECUTE <sql>` calls) and PostgreSQL `numeric` types exclusively (checked for `NaN`, `Infinity`, `-Infinity`, and exact bounds; `isfinite(numeric)` avoided because PG 17.12 only defines `isfinite` for date/time types, verified read-only on `myejcmouwulpsmwvbbcz`).
- **Audit & ledger tamper protection:** `private.guard_append_only()` attaches to both `BEFORE UPDATE OR DELETE FOR EACH ROW` and `BEFORE TRUNCATE FOR EACH STATEMENT` on `public.shift_audit_logs` and `private.mutation_requests`.

---

## 4. Known Security & Verification Gaps

1. **Unverified runtime execution:** Because Docker and a disposable test Supabase database are unavailable, PL/pgSQL runtime paths (`create_nozzle`, `update_nozzle`, `guard_shifts_mutation`, `guard_nozzle_lifecycle`) are syntactically and structurally reviewed rather than executed against a live database.
2. **M1B JWT acceptance blocker persists:** End-to-end authenticated JWT tests remain blocked until a disposable staging/branch database is available or cleanup authorization for `public.profiles` is granted.
