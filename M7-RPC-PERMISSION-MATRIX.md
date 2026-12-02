# FuelShift — M7 Complete RPC & Helper Permission Matrix

- **Date:** 2026-12-02
- **Target Migration:** [20261201000800_m008_authenticated_rpc_grants.sql](file:///C:/Users/nobil/FuelShift/supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql) (`SHA256=464AE4C0D9FC516555FE74A8CA5430B8C385D8611AEFF03B2E6814A951EA7BE7`, `69` statements)
- **Production Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.** (M008 is NOT deployed remotely.)

## 1. Public RPCs (20 of 20 Reviewed — Granted `EXECUTE` to `authenticated` Only)

All 20 functions below are owned by `fuelshift_rpc_owner`, execute as `SECURITY DEFINER SET search_path = ''`, validate JWT `sub` and `private.active_role()` internally, and revoke `PUBLIC`, `anon`, and `service_role`.

| # | Public RPC Exact Signature | Volatility | Writes? | Required Role | Owner / Row Scope | `expected_version` | Idempotency | Audit Event(s) | Pre-M008 Grant (`authenticated`) | M008 Decision |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `public.get_my_profile()` | `STABLE` | No | `ATTENDANT` or `MANAGER` | Own `auth.uid` active profile only | N/A | N/A | None | Granted (M001) | Re-assert `authenticated` |
| 2 | `public.set_threshold(uuid, text)` | `VOLATILE` | Yes | `MANAGER` only | Singleton `id=1` | No (singleton serialized) | Yes | `THRESHOLD_CHANGED` | Revoked | Grant `authenticated` |
| 3 | `public.change_price(uuid, uuid, text)` | `VOLATILE` | Yes | `MANAGER` only | Target nozzle | No | Yes | `PRICE_CHANGED` | Revoked | Grant `authenticated` |
| 4 | `public.create_nozzle(uuid, text, public.product, text, text)` | `VOLATILE` | Yes | `MANAGER` only | Master nozzle table | No | Yes | `NOZZLE_CREATED` | Revoked | Grant `authenticated` |
| 5 | `public.update_nozzle(uuid, uuid, jsonb)` | `VOLATILE` | Yes | `MANAGER` only | Target nozzle | No | Yes | `NOZZLE_UPDATED` | Revoked | Grant `authenticated` |
| 6 | `public.open_shift(uuid)` | `VOLATILE` | Yes | `ATTENDANT` only | Station-wide 1 unresolved + creator `attendant_id` | No (version 1) | Yes | `SHIFT_OPENED` | Revoked | Grant `authenticated` |
| 7 | `public.get_station_availability()` | `STABLE` | No | `ATTENDANT` or `MANAGER` | Boolean `{available}` only (zero IDs/counts) | N/A | N/A | None | Revoked | Grant `authenticated` |
| 8 | `public.get_current_shift()` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `MANAGER`: station; `ATTENDANT`: own only (`null` otherwise) | N/A | N/A | None | Revoked | Grant `authenticated` |
| 9 | `public.preview_meter_sales(uuid, integer, jsonb)` | `STABLE` | No | `ATTENDANT` only | Own `OPEN`/`RETURNED` shift (`NOT_FOUND` else) | Yes | N/A | None | Revoked | Grant `authenticated` |
| 10 | `public.preview_reconciliation(uuid, integer, jsonb, jsonb)` | `STABLE` | No | `ATTENDANT` only | Own `OPEN`/`RETURNED` shift (`NOT_FOUND` else) | Yes | N/A | None | Revoked | Grant `authenticated` |
| 11 | `public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)` | `VOLATILE` | Yes | `ATTENDANT` only | Own `OPEN`/`RETURNED` shift (`NOT_FOUND` else) | Yes | Yes | `READINGS_UPDATED`, `COLLECTIONS_UPDATED` | Revoked | Grant `authenticated` |
| 12 | `public.submit_shift(uuid, uuid, integer)` | `VOLATILE` | Yes | `ATTENDANT` only | Own `OPEN`/`RETURNED` shift (`NOT_FOUND` else) | Yes | Yes | `SHIFT_SUBMITTED` | Revoked | Grant `authenticated` |
| 13 | `public.get_manager_pending_reviews(text, integer)` | `STABLE` | No | `MANAGER` only | `SUBMITTED` shifts only, keyset `shift_number DESC` | N/A | N/A | None | Revoked | Grant `authenticated` |
| 14 | `public.get_shift_detail(uuid)` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `MANAGER`: any; `ATTENDANT`: own only (`NOT_FOUND` else) | N/A | N/A | None | Revoked | Grant `authenticated` |
| 15 | `public.get_shift_audit(uuid, text, integer)` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `MANAGER`: all/filtered; `ATTENDANT`: non-null own shift `APP` events | N/A | N/A | None | Revoked | Grant `authenticated` |
| 16 | `public.return_shift(uuid, uuid, integer, text)` | `VOLATILE` | Yes | `MANAGER` only | `SUBMITTED` shift only | Yes | Yes | `SHIFT_RETURNED` | Revoked | Grant `authenticated` |
| 17 | `public.approve_shift(uuid, uuid, integer, text)` | `VOLATILE` | Yes | `MANAGER` only | `SUBMITTED` shift + verified child summary | Yes | Yes | `SHIFT_APPROVED` | Revoked | Grant `authenticated` |
| 18 | `public.get_dashboard()` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `ATTENDANT`: own recent/current + `available`; `MANAGER`: station counts/settings | N/A | N/A | None | Revoked | Grant `authenticated` |
| 19 | `public.get_active_nozzles(text, integer)` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `ATTENDANT`: active prices only; `MANAGER`: all nozzles | N/A | N/A | None | Revoked | Grant `authenticated` |
| 20 | `public.get_shift_history(public.status, text, integer)` | `STABLE` | No | `ATTENDANT` or `MANAGER` | `ATTENDANT`: own shifts; `MANAGER`: all shifts | N/A | N/A | None | Revoked | Grant `authenticated` |

## 2. Private Functions (25 Total — `private.*` Schema, Owned by `fuelshift_rpc_owner`)

### 2.1 RLS Policy Helpers (2 Functions — `authenticated` Granted for RLS Only)
- `private.active_role()` (`STABLE SECURITY DEFINER SET search_path = ''`) — returns caller's active `public.role` or `NULL`. Revoked from `PUBLIC`, `anon`, `service_role`; `GRANT EXECUTE TO authenticated`.
- `private.can_read_shift(uuid)` (`STABLE SECURITY DEFINER SET search_path = ''`) — nonrecursive RLS predicate returning `true` for `MANAGER` or owner `ATTENDANT`. Revoked from `PUBLIC`, `anon`, `service_role`; `GRANT EXECUTE TO authenticated`.

### 2.2 Internal Helpers & Trigger Functions (23 Functions — Strictly Revoked From ALL App Roles)
All 23 functions below keep `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;`:
- Triggers (`SECURITY INVOKER SET search_path = ''`): `guard_profile_mutation()`, `guard_system_settings_mutation()`, `guard_nozzles_mutation()`, `guard_append_only()`, `guard_nozzle_lifecycle()`, `guard_shifts_mutation()`, `guard_shift_readings_mutation()`, `guard_shift_collections_mutation()`
- Internal calculation, parsing & DTO helpers (`SECURITY DEFINER SET search_path = ''`): `parse_strict_decimal(text, integer, integer)`, `nozzle_dto(public.nozzles)`, `settings_dto(public.system_settings)`, `iso_utc(timestamptz)`, `shift_summary_dto(public.shifts)`, `reading_dto(public.shift_readings)`, `collection_dto(public.shift_collections)`, `shift_detail_dto(uuid)`, `resolve_nozzle_opening(uuid)`, `compute_reconciliation_summary(numeric, numeric, numeric)`, `canonicalize_draft_payload(uuid, integer, jsonb, jsonb)`, `evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean)`, `parse_positive_bigid(text)`, `parse_review_remark(text)`, `audit_dto(public.shift_audit_logs)`.
