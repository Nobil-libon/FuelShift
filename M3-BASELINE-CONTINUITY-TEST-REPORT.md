# M3 Baseline Continuity & Validation Test Report

**Status: Local Static/Contract/Simulation Checks `PASS` — Live Database Runtime & Concurrency Tests `UNVERIFIED` / `BLOCKED`**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Migration verified:** `supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql` (SHA256 `D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D`, `33` statements)

---

## 1. Status Separation

| Category | Scope |
| --- | --- |
| **Implemented** | `scripts/check-m004-opening.mjs`, `tests/unit/m3-opening.test.ts`. |
| **Locally tested** | CLI `3.4.0` statement splitting & transaction/pipeline checks (`check-m001-runner.mjs`, `check-m002-m003.mjs`, `check-m004-opening.mjs`), PostgreSQL `180006` parser (`33` top-level statements + SQL function bodies), `npm test` (`11/11` unit/contract/simulation assertions), `npm run lint`, `npm run typecheck`. |
| **Runtime-unverified** | Live PostgreSQL execution of all 13 M3 opening/baseline/idempotency/concurrency/RBAC scenarios against a real PostgreSQL engine. |
| **Blocked** | Real-user authenticated JWT & multi-session concurrency tests (`Docker` local engine unreachable; no disposable test Supabase instance; `M1B` cleanup blocker). |

---

## 2. Scenario Coverage Matrix (Static SQL + Simulation vs. Live DB)

| Scenario | Local Static / Contract / Simulation Evidence | Live PostgreSQL Runtime Status |
| --- | --- | --- |
| First-use baseline (`initial_reading`) | Verified in `resolve_nozzle_opening(uuid)` SQL + `tests/unit/m3-opening.test.ts` | **UNVERIFIED (runtime)** |
| Latest `APPROVED` closing continuity & missing-closing `INTEGRITY_ERROR` | Verified `WHERE s.status = 'APPROVED'::public.status ORDER BY s.shift_number DESC LIMIT 1` + null-closing `INTEGRITY_ERROR` + unit test | **UNVERIFIED (runtime)** |
| `RETURNED` shift does not advance baseline | Verified query filters strictly to `'APPROVED'`, plus `SHIFT_EXISTS` block + unit test | **UNVERIFIED (runtime)** |
| `SUBMITTED` / `OPEN` shifts do not advance baseline | Verified query filters strictly to `'APPROVED'`, plus `SHIFT_EXISTS` block + unit test | **UNVERIFIED (runtime)** |
| Existing unresolved shift rejection (`SHIFT_EXISTS`) | Verified in `open_shift` + `uq_shifts_one_unresolved` + unit test | **UNVERIFIED (runtime)** |
| No active nozzles (`NO_ACTIVE_NOZZLES`) & `>100` guard | Verified in `open_shift` (`v_active_count = 0` / `> 100`) + unit test | **UNVERIFIED (runtime)** |
| Inactive nozzle exclusion | Verified `WHERE is_active = true` in nozzle lock & snapshot loop + unit test | **UNVERIFIED (runtime)** |
| Price snapshot immutability on master price change | Verified `shift_readings.price_snapshot` column & `guard_shift_readings_mutation` + unit test | **UNVERIFIED (runtime)** |
| Duplicate request replay | Verified `private.mutation_requests` check returns stored `response` without creating duplicate shift/audit + unit test | **UNVERIFIED (runtime)** |
| Idempotency conflict (`IDEMPOTENCY_CONFLICT`) | Verified operation + canonical input comparison in `open_shift` + unit test | **UNVERIFIED (runtime)** |
| Failure rollback | Verified `BEGIN ... EXCEPTION WHEN OTHERS` subtransaction scope in `open_shift` + unit simulation | **UNVERIFIED (runtime)** |
| Concurrent opening attempts (`T04`) | Verified station singleton `FOR UPDATE` lock order + `uq_shifts_one_unresolved` + `unique_violation`/`CONFLICT` handler + `Promise.all` simulation | **BLOCKED / UNVERIFIED (needs live concurrent JWT sessions)** |
| Unauthorized role, inactive profile & cross-attendant isolation | Verified `private.active_role()` checks + `get_current_shift` `{shift: null}` for other owner + unit test | **BLOCKED / UNVERIFIED (needs live JWT sessions)** |

---

## 3. Executed Local Commands & Outputs

1. `node scripts/check-m001-runner.mjs` -> Exit `0` (`PASS: CLI 3.4.0 splitter classified 39 M001 statements...`).
2. `node scripts/check-m002-m003.mjs` -> Exit `0` (`PASS` M002 `99` statements, M003 `66` statements, grammar `180006`).
3. `node scripts/check-m004-opening.mjs` -> Exit `0` (`PASS: supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql (SHA256=D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D, statements=33, grammar=180006)`).
4. `npm.cmd test` -> Exit `0` (`tests 11`, `pass 11`, `fail 0`, `skipped 0`).
5. `npm.cmd run lint` -> Exit `0` (`eslint src tests`).
6. `npm.cmd run typecheck` -> Exit `0` (`next typegen && tsc --noEmit`).
