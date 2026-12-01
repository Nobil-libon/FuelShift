# M2 Local Validation Report (`M002` & `M003`)

**Overall Local Validation Verdict: `PASS` (Static/Parser/Unit/Lint/Typecheck) — Live Database Execution & JWT Acceptance `UNVERIFIED` / `BLOCKED`**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Production target (`myejcmouwulpsmwvbbcz`):** **Not modified** (read-only PG 17.12 `isfinite` overload check only prior to finalizing SQL)

---

## 1. Status Matrix

| Category | Scope |
| --- | --- |
| **Implemented** | `20261201000200_m002_config_and_audit.sql`, `20261201000300_m003_shift_domain.sql`, `scripts/check-m002-m003.mjs`, `tests/unit/m002-m003.test.ts`. |
| **Locally validated** | `scripts/check-m001-runner.mjs`, `scripts/check-m002-m003.mjs` (`pgsql-parser` grammar `180006` + Supabase CLI `3.4.0` splitter/classifier), `npm.cmd test` (`7/7`), `npm.cmd run lint`, `npm.cmd run typecheck`, SHA256 checks. |
| **Database execution verified** | **Not executed** for M002/M003. Only read-only `pg_proc` check on PG 17.12 (`isfinite` overloads) ran before finalizing numeric finiteness predicates. |
| **Not tested** | Live DDL execution, PL/pgSQL trigger/function execution, concurrent RPC serialization (`T04`, `T13`, `T30`), rounding fixture (`T06`, `T33`), Playwright E2E, production build. |
| **Blocked** | Real-user JWT acceptance (`M1B` blocked; Docker local DB unavailable; no disposable test Supabase project). |
| **Pending production approval** | Remote execution of M002 and M003 on `myejcmouwulpsmwvbbcz`. |

---

## 2. Migration SHA256 Checksums

| Migration | SHA256 | Statements | Status |
| --- | --- | --- | --- |
| `supabase/migrations/20261201000100_m001_foundation.sql` | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` | 39 | Unchanged (deployed M1) |
| `supabase/migrations/20261201000200_m002_config_and_audit.sql` | `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3` | 99 | Locally validated; pending approval |
| `supabase/migrations/20261201000300_m003_shift_domain.sql` | `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0` | 66 | Locally validated; pending approval |

---

## 3. Executed Commands & Actual Outputs

### 3.1 `node scripts/check-m001-runner.mjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: CLI 3.4.0 splitter classified 39 M001 statements; no transaction control or pipeline split; 7 default protections, 1 table, 3 functions, 2 fixed-path definers.
PASS: grants and trigger creation precede ownership transfer.
```

### 3.2 `node scripts/check-m002-m003.mjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: supabase/migrations/20261201000200_m002_config_and_audit.sql (SHA256=62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3, statements=99, grammar=180006)
PASS: supabase/migrations/20261201000300_m003_shift_domain.sql (SHA256=BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0, statements=66, grammar=180006)
```
Verified assertions:
- M001 SHA256 unchanged (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`).
- Exact statement count match between Supabase CLI `3.4.0` `splitAndTrim` and `pgsql-parser` AST (`99` in M002, `66` in M003).
- `0` top-level transaction-control statements, `0` pipeline-incompatible statements, no `-- pg-delta: transaction=false`.
- `ENABLE` + `FORCE ROW LEVEL SECURITY` and broad revocations (`PUBLIC, anon, authenticated, service_role`) on all 7 new/supporting tables.
- All 10 M002 functions and 5 M003 functions: `REVOKE ALL` and trigger/grant setup strictly precede `ALTER FUNCTION ... OWNER TO fuelshift_rpc_owner`.
- Zero `auth.uid()` dependencies, zero dynamic SQL `EXECUTE` in PL/pgSQL bodies, zero floating-point types, and zero premature `EXECUTE` grants on M002 configuration RPCs.
- All SQL-language function bodies (`private.nozzle_dto`, `private.settings_dto`, `private.can_read_shift`) parsed cleanly.

### 3.3 `npm.cmd test` (`tsx --test tests/unit/*.test.ts`)
- **Exit code:** `0`
- **Output:**
```text
✔ active profiles accept only the verified caller and the two application roles (2.6399ms)
✔ missing, inactive, malformed, foreign, and metadata-only identities fail closed (0.393ms)
✔ configuration rejects other projects, missing keys, and secret keys (0.2944ms)
✔ M001 migration remains unmodified at verified production hash (0.836ms)
✔ M002 defines required enums, singleton settings, nozzles, audit log, and private ledger (0.2536ms)
✔ M003 defines shifts, readings, collections, generated exact decimals, partial index, and guards (0.1467ms)
✔ M002 and M003 do not prematurely expose business mutation RPCs or direct writes (0.4305ms)
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1778.8096
```

### 3.4 `npm.cmd run lint` (`eslint src tests`)
- **Exit code:** `0` (0 warnings/errors).

### 3.5 `npm.cmd run typecheck` (`next typegen && tsc --noEmit`)
- **Exit code:** `0` (`✓ Types generated successfully`).
