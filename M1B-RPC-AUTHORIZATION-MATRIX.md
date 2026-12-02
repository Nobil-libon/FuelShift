# FuelShift — M1B RPC Authorization Matrix Report

- **Date:** 2026-12-02
- **Target Stack:** Disposable local Supabase PostgREST (`http://127.0.0.1:54321/rest/v1/rpc/*`) + PostgreSQL `17.12` (`M001`–`M008` post-remediation)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was strictly untouched (`M001` only). Production deployment is NOT authorized.**
- **Matrix Summary:** **PASS (100% of all `20` public RPCs, `3` cursor-paginated endpoints, `23` internal private helpers/triggers, and `fuelshift_rpc_owner` non-assumption checks verified live post-remediation).**

## 1. Public RPC PostgREST Authorization & Runtime Results (All 20 Signatures)

All `20` public RPCs were additionally swept (`M1B-RPC-20-GATE-SWEEP`) after the clean DB reset against `ANON` (`20/20` HTTP `401`), `INACT1` (`20/20 FORBIDDEN`), and `NOP1` (`20/20 FORBIDDEN`) with identical before/after DB counts:

| ID | Public RPC Signature | `ANON` (`no JWT`) | `ATTENDANT` (`ATT1` / `ATT2`) | `MANAGER` (`MGR1`) | `INACT1` / `NOP1` | Verified Run Window | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **M1B-RPC-01** | `public.set_threshold(p_request_id, p_amount_text)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200 ok=true` (`100.00`) (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-02** | `public.create_nozzle(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200 ok=true` (`P01`, `D01`, `P02`) (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-03** | `public.change_price(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200 ok=true` (`D01 -> 94.00`) (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-04** | `public.update_nozzle(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200 ok=true` (`P02 -> inactive`) (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-05** | `public.get_station_availability()` | `401` (`PASS`) | `200 {available: bool}` (`PASS`) | `200 {available: bool}` (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-06** | `public.get_active_nozzles(...)` | `401` (`PASS`) | `2` active nozzles without `is_active` field (`PASS`) | `3` nozzles incl. `P02 (is_active: false)` (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |
| **M1B-RPC-07** | `public.open_shift(p_request_id)` | `401` (`PASS`) | `ATT1`: `200 OPEN v=1` (`COALESCE` fixed); `ATT2` race: `SHIFT_EXISTS` (`PASS`) | `FORBIDDEN` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-08** | `public.get_current_shift()` | `401` (`PASS`) | Owner sees shift; non-owner sees `{shift: null}` (`PASS`) | Sees active shift or `{shift: null}` (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & **Post-reset live PASS** | **PASS** |
| **M1B-RPC-09** | `public.preview_meter_sales(...)` | `401` (`PASS`) | Owner: `200` (`total_sales="26655.00"`); DB `closing_reading` stays `NULL` (`PASS`) | `FORBIDDEN` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-10** | `public.preview_reconciliation(...)` | `401` (`PASS`) | Owner: `200` (`-100.00`/`+100.00` unflagged; `-100.01`/`+100.01` flagged) (`PASS`) | `FORBIDDEN` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-11** | `public.save_shift_draft(...)` | `401` (`PASS`) | Owner: `200 v=2/v=5`; `ATT2`: `NOT_FOUND`; stale: `STALE_VERSION` (`PASS`) | `FORBIDDEN` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-12** | `public.submit_shift(...)` | `401` (`PASS`) | Owner: `200 SUBMITTED v=3/v=6`; `ATT2`: `NOT_FOUND` (`PASS`) | `FORBIDDEN` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-13** | `public.get_manager_pending_reviews(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200` page `[1]`, empty after cur, `9223372036854775807` max ok; `0`/`abc`/`overflow` -> `INVALID_INPUT` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset cursor PASS** | **PASS** |
| **M1B-RPC-14** | `public.get_shift_detail(p_id)` | `401` (`PASS`) | Owner sees full DTO; `ATT2` gets `NOT_FOUND` (`PASS`) | Sees full shift + readings + collections (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-15** | `public.get_shift_audit(...)` | `401` (`PASS`) | `null` -> `INVALID_INPUT`; `ATT1` own shift -> `APP` events only; `ATT2` -> `NOT_FOUND` (`PASS`) | Paginated `id 29..25 -> 24..20 -> []` via `int8`; max `9223372036854775807` ok; overflow -> `INVALID_INPUT` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset cursor + live PASS** | **PASS** |
| **M1B-RPC-16** | `public.return_shift(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | Blank remark -> `INVALID_INPUT`; valid remark -> `200 RETURNED v=4` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-17** | `public.approve_shift(...)` | `401` (`PASS`) | `FORBIDDEN` (`PASS`) | `200 APPROVED v=7/v=4`; post-approval re-calls -> `INVALID_STATE` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-18** | `public.get_dashboard()` | `401` (`PASS`) | Empty & populated (`recent=[3,2,1]`, `available=false/true`, zero `42883` errors) (`PASS`) | `{role:"MANAGER", settings, ...}` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset live PASS** | **PASS** |
| **M1B-RPC-19** | `public.get_shift_history(...)` | `401` (`PASS`) | `ATT1`: `3` own shifts; `ATT2`: `0` shifts (`PASS`) | Cursor pages `[3,2] -> [1] -> []`, max `9223372036854775807` ok, `-5` -> `INVALID_INPUT` (`PASS`) | `FORBIDDEN` (`PASS`) | **Post-reset cursor + live PASS** | **PASS** |
| **M1B-RPC-20** | `public.get_my_profile()` | `401` (`PASS`) | Own active profile (`ATTENDANT`) (`PASS`) | Own active profile (`MANAGER`) (`PASS`) | `FORBIDDEN` (`PASS`) | Pre-fix & Post-reset | **PASS** |

## 2. Internal Functions & `fuelshift_rpc_owner` Isolation (Re-verified Post-Reset)

- **`M1B-PRIV-01` (PostgREST `private` schema):** `GET /rest/v1/mutation_requests` with `Accept-Profile: private` returned `406 PGRST106 Invalid schema: private`.
- **`M1B-PRIV-02` (Direct SQL `SET LOCAL ROLE authenticated`):** `pg_catalog.has_function_privilege('authenticated', ..., 'EXECUTE')` was `false` across all `23` internal helpers/triggers, direct `SELECT count(*) FROM private.mutation_requests` failed with `42501`, and `PERFORM private.parse_positive_bigid('1')` failed with `42501`.
- **`M1B-PRIV-03` (Role assumption):** JWT claiming `role: "fuelshift_rpc_owner"` failed `403 SQLSTATE 42501 permission denied to set role "fuelshift_rpc_owner"`, and SQL `SET ROLE fuelshift_rpc_owner` as `authenticated` failed `42501`.
