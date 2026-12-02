# FuelShift — M7B PostgreSQL 17.12 Catalog Verification Report

- **Date:** 2026-12-02
- **Inspected Database:** Disposable local Supabase PostgreSQL `17.12` (`tmp/local-supabase`, `127.0.0.1:54322`) immediately after clean sequential `db reset --no-seed --yes` applying `M001`–`M008` end-to-end.
- **Matrix Reference:** [M7-RPC-PERMISSION-MATRIX.md](file:///C:/Users/nobil/FuelShift/M7-RPC-PERMISSION-MATRIX.md)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was NEVER queried or modified.**

## 1. Applied Migrations (`supabase_migrations.schema_migrations`)

All `8` migration versions were verified present in local `supabase_migrations.schema_migrations`:
- `20261201000100` (M001)
- `20261201000200` (M002)
- `20261201000300` (M003)
- `20261201000400` (M004)
- `20261201000500` (M005)
- `20261201000600` (M006)
- `20261201000700` (M007)
- `20261201000800` (M008)

## 2. Schemas, Tables, Constraints, Indexes, RLS, and Triggers

| Object Class | Verified Post-M008 Catalog Result (PostgreSQL 17.12) | Status vs Architecture |
| :--- | :--- | :--- |
| **Tables & Forced RLS** | All `8` tables (`private.mutation_requests`, `public.nozzles`, `public.profiles`, `public.shift_audit_logs`, `public.shift_collections`, `public.shift_readings`, `public.shifts`, `public.system_settings`) exist with `relrowsecurity = true` and `relforcerowsecurity = true` | **PASS** |
| **RLS Policies** | `26` `pg_policies` rows across `8` tables: `fuelshift_rpc_owner` internal policies (`INSERT`/`UPDATE`/`SELECT`) and `authenticated` `SELECT`-only read policies | **PASS** |
| **Constraints (`pg_constraint`)** | `57` constraints (`CHECK`, `FOREIGN KEY`, `PRIMARY KEY`, `UNIQUE`) across all `8` tables | **PASS** |
| **Indexes (`pg_indexes`)** | `20` indexes including partial unique index `uq_shifts_one_unresolved`, `uq_shift_audit_logs_app_event`, `uq_shift_audit_logs_admin_event`, and keyset/FK indexes | **PASS** |
| **Triggers (`pg_trigger`)** | `11` non-internal triggers enabled (`tgenabled = 'O'`) across all `8` tables | **PASS** |
| **Table & Column ACLs (`authenticated`)** | `SELECT` only across the `7` `public` tables (`0` `INSERT`/`UPDATE`/`DELETE` grants; `0` privileges on `private.mutation_requests`) | **PASS** |
| **Table & Column ACLs (`public`, `anon`, `service_role`)** | Zero table or column grants across all `8` tables | **PASS** |
| **Table & Column ACLs (`fuelshift_rpc_owner`)** | Minimal column-level `INSERT`/`UPDATE`/`SELECT` grants required for RPC execution (`26` grouped column-privilege entries total across `public`/`private`) | **PASS** |

## 3. Function Ownership, `search_path`, and Full 45-Function ACL Matrix

| Namespace | Function Count | Owner = `fuelshift_rpc_owner` | Security Attribute | Fixed Empty `search_path = ""` | `public` / `anon` / `service_role` `EXECUTE` | `authenticated` `EXECUTE` | Match vs [M7-RPC-PERMISSION-MATRIX.md](file:///C:/Users/nobil/FuelShift/M7-RPC-PERMISSION-MATRIX.md) |
| :--- | :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| **`public`** | `20` | `20 / 20` | `20 / 20` `SECURITY DEFINER` | `20 / 20` (`search_path=""`) | `0 / 20` (`false` across all 3 roles) | **`20 / 20` (`true` on all 20 public RPCs)** | **EXACT MATCH** |
| **`private` (RLS helpers)** | `2` | `2 / 2` | `2 / 2` `SECURITY DEFINER` | `2 / 2` (`search_path=""`) | `0 / 2` (`false` across all 3 roles) | **`2 / 2` (`private.active_role()`, `private.can_read_shift(uuid)` = `true`)** | **EXACT MATCH** |
| **`private` (internal/triggers)** | `23` | `23 / 23` | `15` `DEFINER` helpers + `8` `INVOKER` guards | `23 / 23` (`search_path=""`) | `0 / 23` (`false` across all 3 roles) | **`0 / 23` (`false` on all 23 internal helpers/triggers)** | **EXACT MATCH** |

## 4. Before / After Membership Restoration & Transactional Rollback Proof

| Check | Role / Member / Grantor | `admin_option` | `inherit_option` | `set_option` | Result |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Pre-M008 Baseline (`M001`–`M007`)** | `fuelshift_rpc_owner` ← `postgres` (`grantor = supabase_admin`) | `true` | `false` | `false` | Single row (`1`) |
| **During Temp Switch (`M008` Window)** | Extra row: `fuelshift_rpc_owner` ← `postgres` (`grantor = postgres`) | `false` | `false` | `true` | Enabled `SET ROLE fuelshift_rpc_owner` without touching `supabase_admin` row |
| **Post-M008 Final State** | `fuelshift_rpc_owner` ← `postgres` (`grantor = supabase_admin`) | `true` | `false` | `false` | **Single row (`1`, OID `17874` in clean reset DB); `0` app-role memberships in `fuelshift_rpc_owner`; `0` extra memberships (`26` total system/supabase rows match pre-M008 baseline)** |
| **Failure Rollback Test (`BEGIN; GRANT ...; SET ROLE ...; REVOKE ...; ROLLBACK;`)** | Verified live after `M008` | — | — | — | Restored `current_user = postgres`, preserved `public.get_my_profile()` grant (`t`), preserved `1` membership row (`supabase_admin`) |
