# FuelShift — M7B PostgreSQL 17.12 Catalog Verification Report

- **Date:** 2026-12-02
- **Inspected Database:** Disposable local Supabase PostgreSQL `17.12` (`tmp/local-supabase`, `127.0.0.1:54322`) immediately after `M001`–`M007` succeeded and `M008` rolled back.
- **Matrix Reference:** [M7-RPC-PERMISSION-MATRIX.md](file:///C:/Users/nobil/FuelShift/M7-RPC-PERMISSION-MATRIX.md)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was not queried or modified.**

## 1. Applied Migrations (`supabase_migrations.schema_migrations`)

Observed versions in local `supabase_migrations.schema_migrations`:
- `20261201000100` (M001)
- `20261201000200` (M002)
- `20261201000300` (M003)
- `20261201000400` (M004)
- `20261201000500` (M005)
- `20261201000600` (M006)
- `20261201000700` (M007)
- `20261201000800` (M008) — **NOT PRESENT** (atomic rollback verified)

## 2. Schemas, Enums, Tables, Constraints, Indexes, RLS, and Triggers

| Object Class | Verified Catalog Result (PostgreSQL 17.12) | Status vs Baseline |
| :--- | :--- | :--- |
| **Role & Membership** | `postgres` -> `fuelshift_rpc_owner` (`grantor=supabase_admin`, `admin_option=true`, `inherit_option=false`, `set_option=false`) | Option A intact (explains M008 `42501`) |
| **Enums (`public`)** | `6` enums: `product`, `role`, `status`, `audit_actor_kind`, `audit_action`, `audit_entity_type` | **PASS** |
| **Tables & RLS** | All `8` tables (`private.mutation_requests`, `public.nozzles`, `public.profiles`, `public.shift_audit_logs`, `public.shift_collections`, `public.shift_readings`, `public.shifts`, `public.system_settings`) have `relrowsecurity = true` and `relforcerowsecurity = true` | **PASS** |
| **RLS Policies** | `26` `pg_policies` rows across `8` tables: `fuelshift_rpc_owner` internal policies (`INSERT`/`UPDATE`/`SELECT`) and `authenticated` `SELECT`-only read policies | **PASS** |
| **Constraints (`pg_constraint`)** | `57` constraints (`CHECK`, `FOREIGN KEY`, `PRIMARY KEY`, `UNIQUE`) across `public` (`7` tables) and `private.mutation_requests` | **PASS** |
| **Indexes (`pg_indexes`)** | `20` indexes including partial unique index `uq_shifts_one_unresolved`, `uq_shift_audit_logs_app_event`, `uq_shift_audit_logs_admin_event`, and keyset/FK indexes | **PASS** |
| **Triggers (`pg_trigger`)** | `11` non-internal triggers enabled (`tgenabled = 'O'`) across all `8` tables (`guard_profile_mutation`, `guard_system_settings_mutation`, `guard_nozzles_mutation`, `guard_nozzle_lifecycle`, `guard_shifts_mutation`, `guard_shift_readings_mutation`, `guard_shift_collections_mutation`, `guard_shift_audit_logs_immutable`, `guard_shift_audit_logs_no_truncate`, `guard_mutation_requests_immutable`, `guard_mutation_requests_no_truncate`) | **PASS** |
| **Table & Column ACLs (`authenticated`)** | `SELECT` only across the `7` `public` tables (`0` `INSERT`/`UPDATE`/`DELETE` grants; `0` privileges on `private.mutation_requests`). Zero table/column grants for `anon`, `public`, or `service_role` | **PASS** |
| **Table & Column ACLs (`fuelshift_rpc_owner`)** | Minimal column-level `INSERT`/`UPDATE`/`SELECT` grants matching M002–M006 RPC execution requirements | **PASS** |
| **Default ACLs (`pg_default_acl`)** | `postgres` default ACLs in `public` grant `SELECT`/`EXECUTE`/`USAGE` only to `postgres` (`0` default grants from `postgres` to `anon`, `authenticated`, or `service_role`) | **PASS** |

## 3. Function Security & ACL Comparison Against M7 Permission Matrix

| Namespace | Function Count | Owner = `fuelshift_rpc_owner` | `SECURITY DEFINER` | Empty `search_path = ""` | Pre-M008 `public`/`anon`/`service_role` `EXECUTE` | Pre-M008 `authenticated` `EXECUTE` | Match vs [M7-RPC-PERMISSION-MATRIX.md](file:///C:/Users/nobil/FuelShift/M7-RPC-PERMISSION-MATRIX.md) |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **`public`** | `20` | `20 / 20` | `20 / 20` | `20 / 20` (`0` missing) | `0 / 20` (`false` across all 20) | **ONLY `get_my_profile` (`true`)**; remaining `19` RPCs remain `false` | Matches **Pre-M008** baseline; pending **M008** grant of remaining `19` public RPCs |
| **`private`** | `25` | `25 / 25` | `17` helper `DEFINER` + `8` trigger `INVOKER` | `25 / 25` (`0` missing) | `0 / 25` (`false` across all 25) | **ONLY `active_role` and `can_read_shift` (`true`)**; remaining `23` internal helpers/triggers are `false` | **Exact match** (M008 intentionally leaves all `23` internal private functions inaccessible) |

### Key Finding
M001–M007 produced an intact, fail-closed PostgreSQL 17.12 schema with `0` leaked table privileges, `0` leaked `private.*` helpers, `0` missing `search_path = ""` settings, and `19` public RPCs still locked down (`authenticated = false`) strictly because M008 rolled back cleanly before granting them.
