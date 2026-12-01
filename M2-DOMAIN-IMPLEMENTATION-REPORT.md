# M2 Domain Implementation Report (`M002` & `M003`)

**Status: Implemented Locally and Statically Validated — NOT Executed Against Production (`myejcmouwulpsmwvbbcz`)**

- **Date:** 2026-12-02 (Asia/Calcutta)
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production) — **untouched; no remote migration or write SQL executed**
- **Baseline:** `FuelShift_Technical_Architecture_and_Implementation_Plan_v1.1.pdf` (§§5, 6, 7, 8, 11, 12, 13) + approved M001 Option A & JWT claim expression

---

## 1. Status Matrix

| Category | Scope |
| --- | --- |
| **Implemented** | `supabase/migrations/20261201000200_m002_config_and_audit.sql` (SHA256 `62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3`, 99 statements); `supabase/migrations/20261201000300_m003_shift_domain.sql` (SHA256 `BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0`, 66 statements); `scripts/check-m002-m003.mjs`; `tests/unit/m002-m003.test.ts`. |
| **Locally validated** | PostgreSQL 18 grammar parsing (`pgsql-parser` `180006`), Supabase CLI `3.4.0` statement splitting & transaction/pipeline classification, SQL-body parsing (`nozzle_dto`, `settings_dto`, `can_read_shift`), M001 immutability hash check (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`), ownership-order/RLS/grant assertions, `npm test` (`7/7`), `npm run lint`, `npm run typecheck`. |
| **Database execution verified** | **None for M002/M003** (Docker local DB is unavailable and no separate disposable test project exists). M001 remains executed and structurally verified on `myejcmouwulpsmwvbbcz`. |
| **Not tested** | Live DDL execution of M002/M003, live PL/pgSQL trigger/RPC execution, concurrent shift-opening/approval races (`T04`, `T13`, `T30`), generated-column runtime rounding (`T06`, `T33`), and idempotency ledger replay (`T27`). |
| **Blocked** | Real-user authenticated JWT / RLS acceptance testing (`M1B` blocked on `guard_profile_mutation` + `ON DELETE RESTRICT` cleanup conflict; no disposable non-production Supabase instance available). |
| **Pending production approval** | Execution of M002 and M003 on `myejcmouwulpsmwvbbcz` (and subsequent M004 lifecycle/preview/read RPC exposure). |

---

## 2. M002 — Configuration & Audit Foundation (`20261201000200_m002_config_and_audit.sql`)

### Enums (`public`)
- `public.product`: `('PETROL', 'DIESEL')`
- `public.status`: `('OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED')`
- `public.audit_actor_kind`: `('APP', 'ADMIN')`
- `public.audit_action`: `('SHIFT_OPENED', 'READINGS_UPDATED', 'COLLECTIONS_UPDATED', 'SHIFT_SUBMITTED', 'SHIFT_RETURNED', 'SHIFT_APPROVED', 'NOZZLE_CREATED', 'NOZZLE_UPDATED', 'PRICE_CHANGED', 'THRESHOLD_CHANGED', 'PROFILE_PROVISIONED', 'PROFILE_ACTIVATED', 'PROFILE_DEACTIVATED', 'ACCOUNT_RECOVERY')`
- `public.audit_entity_type`: `('SHIFT', 'NOZZLE', 'SETTINGS', 'PROFILE')`

### Tables, Constraints & Indexes
1. **`public.system_settings`:** Singleton `id smallint PRIMARY KEY CHECK (id = 1)`, `discrepancy_threshold numeric(14,2)` bounded `[0, 999999999999.99]` (excluding `NaN`, `Infinity`, `-Infinity`), `updated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT`, `updated_at timestamptz`. Seeded with `(1, 100.00, NULL)` before attaching `guard_system_settings_mutation`.
2. **`public.nozzles`:** `id uuid PK`, `code text UNIQUE` (`[A-Z0-9_-]{1,24}`, trimmed, no `\r`/`\n`), `product public.product`, `price_per_litre numeric(10,2)` `[0.01, 9999.99]`, `initial_reading numeric(14,3)` `[0, 999999999.999]`, `is_active boolean DEFAULT true`, `created_by REFERENCES public.profiles(id) ON DELETE RESTRICT`, `created_at`, `updated_at`, plus partial active index `idx_nozzles_active_code`.
3. **`public.shift_audit_logs`:** `id bigint GENERATED ALWAYS AS IDENTITY PK (> 0)`, nullable `shift_id uuid` (FK deferred to M003), `actor_id REFERENCES public.profiles(id)`, `actor_kind`, `operator_ref`, non-nil `request_id uuid`, `action`, `entity_type`, `entity_id`, `before_data`, `after_data`, `remark`, `created_at`, with `chk_audit_actor_consistency` and `chk_audit_action_entity_consistency`, unique indexes `uq_shift_audit_logs_app_event` and `uq_shift_audit_logs_admin_event`, and read indexes `(shift_id, id DESC)` and `(created_at DESC, id DESC)`.
4. **`private.mutation_requests`:** Composite `PRIMARY KEY (actor_id, request_id)`, `actor_id REFERENCES public.profiles(id) ON DELETE RESTRICT`, non-nil `request_id`, `operation` restricted to the exact 9 v1.1 mutation RPC names, `canonical_input jsonb`, `response jsonb`, `created_at`.

### Guards, Helpers & Ungranted Config RPCs
- Guards: `private.guard_system_settings_mutation()`, `private.guard_nozzles_mutation()` (enforces <= 100 active nozzles, immutable creation metadata, no deletion), `private.guard_append_only()` (row `BEFORE UPDATE OR DELETE` + statement `BEFORE TRUNCATE` on `shift_audit_logs` and `mutation_requests`).
- Helpers: `private.parse_strict_decimal(text, integer, integer)`, `private.nozzle_dto(public.nozzles)`, `private.settings_dto(public.system_settings)`.
- Configuration RPC definitions (all `SECURITY DEFINER SET search_path = ''`, owned by `fuelshift_rpc_owner`, and **ungranted** to `PUBLIC`, `anon`, `authenticated`, and `service_role` until M004):
  - `public.set_threshold(uuid, text)`
  - `public.change_price(uuid, uuid, text)`
  - `public.create_nozzle(uuid, text, public.product, text, text)`
  - `public.update_nozzle(uuid, uuid, jsonb)`

---

## 3. M003 — Shift Domain Foundation (`20261201000300_m003_shift_domain.sql`)

### Tables, Generated Columns, Constraints & Indexes
1. **`public.shifts`:** `id uuid PK`, `shift_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE (> 0)`, `settings_id smallint DEFAULT 1 CHECK (settings_id = 1) REFERENCES public.system_settings(id)`, `attendant_id REFERENCES public.profiles(id)`, `status public.status DEFAULT 'OPEN'`, `opened_at`, `submitted_at`, `reviewed_at`, `reviewed_by`, `review_remark` (trimmed 1..500), `threshold_snapshot numeric(14,2)`, nullable financial quartet (`total_sales numeric(20,2)`, `total_collections numeric(20,2)`, `discrepancy numeric(20,2)`, `is_discrepancy_flagged boolean`), `version integer DEFAULT 1 (> 0)`, `created_at`, `updated_at`.
   - Enforces `chk_shifts_financial_quartet` (all-or-none quartet, `discrepancy = total_collections - total_sales`, `is_discrepancy_flagged = (abs(discrepancy) > threshold_snapshot)`), `chk_shifts_status_metadata`, and `chk_shifts_chronology`.
   - Indexes: `uq_shifts_one_unresolved` partial unique index `(settings_id) WHERE status IN ('OPEN', 'SUBMITTED', 'RETURNED')`, `idx_shifts_attendant_number_desc`, `idx_shifts_status_number_desc`.
2. **`public.shift_readings`:** `id uuid PK`, `shift_id REFERENCES public.shifts(id)`, `nozzle_id REFERENCES public.nozzles(id)`, immutable snapshots (`nozzle_code_snapshot`, `product_snapshot`, `opening_reading numeric(14,3)`, `price_snapshot numeric(10,2)`), `closing_reading numeric(14,3) CHECK (closing_reading >= opening_reading)`, generated `litres_sold numeric(14,3)` (`closing_reading - opening_reading`), generated `sales_amount numeric(20,2)` (`pg_catalog.round((closing_reading - opening_reading) * price_snapshot, 2)`), `UNIQUE (shift_id, nozzle_id)`, and `idx_shift_readings_nozzle_shift`.
3. **`public.shift_collections`:** `shift_id PK/FK REFERENCES public.shifts(id)`, explicit nonnegative `cash`, `upi`, `card` (`numeric(14,2)`, no default), generated `total_collection numeric(20,2)` (`cash + upi + card`), `updated_by REFERENCES public.profiles(id)`, `updated_at`.
4. **Deferred Audit FK & Finalized Policy:** Attaches `fk_shift_audit_logs_shift` (`shift_id REFERENCES public.shifts(id) ON DELETE RESTRICT`), creates `private.can_read_shift(uuid)`, and updates `shift_audit_logs_authenticated_read` to permit attendants to read `APP` events for their own shifts.

### Lifecycle Guards
- `private.guard_nozzle_lifecycle()` on `public.nozzles` (blocks membership/identity changes during unresolved shifts and locks `code`/`product`/`initial_reading` after first `shift_readings` reference).
- `private.guard_shifts_mutation()` on `public.shifts` (blocks deletes, validates initial `OPEN` insert, locks `APPROVED` shifts, validates exact transitions and `version + 1`, protects review/financial summaries, verifies persisted readings and collections before `SUBMITTED`/`APPROVED`).
- `private.guard_shift_readings_mutation()` on `public.shift_readings` (blocks deletes, restricts inserts to `OPEN` parent, restricts updates to `OPEN`/`RETURNED` parent, locks snapshots).
- `private.guard_shift_collections_mutation()` on `public.shift_collections` (blocks deletes, restricts writes to `OPEN`/`RETURNED` parent, locks `shift_id`, verifies `updated_by` against caller JWT claim).
