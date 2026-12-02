# FuelShift — M1B JWT & Authentication Acceptance Report

- **Date:** 2026-12-02
- **Environment:** Disposable local Supabase stack (`tmp/local-supabase`: GoTrue Auth + PostgREST `http://127.0.0.1:54321`, PostgreSQL `17.12` on `127.0.0.1:54322`, post-remediation `M001`–`M008` applied sequentially after clean `db reset --no-seed --yes`)
- **Production Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was strictly untouched (`M001` only). Production deployment is NOT authorized.**
- **Overall Phase 1 & Phase 2 Status:** **PASS** (Verified initially prior to SQL remediation and re-verified on the cleanly reset post-remediation stack.)

## 1. Phase 1 Provisioned Local Accounts & Non-Bypass Cleanup Protocol

All `5` disposable identities were provisioned via Supabase GoTrue Auth (`POST /auth/v1/admin/users`, `email_confirm: true`), with authorized profiles created inside one atomic operator transaction inserting `public.profiles` plus immutable `ADMIN` audit records (`actor_kind = 'ADMIN'`, `operator_ref = 'm1b-local-operator'`, `PROFILE_PROVISIONED` / `PROFILE_DEACTIVATED`) in `public.shift_audit_logs`:

| Account Alias | Post-Reset Auth UUID | Email | DB Profile Role | Active? | Notes / Adversarial Role |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `ATT1` | `f8975814-ff94-46e3-aaee-98a68f8d60fa` | `attendant01@fuelshift.local` | `ATTENDANT` | `true` | Seeded with spoofed `raw_user_meta_data.role = "MANAGER"` and updated live via `PUT /auth/v1/user` |
| `ATT2` | `31be5e11-445e-452e-8204-5b557bfbf970` | `attendant02@fuelshift.local` | `ATTENDANT` | `true` | Second active attendant for cross-user isolation & concurrent shift open race |
| `MGR1` | `32162871-dafc-441a-8044-81a9054479ec` | `manager01@fuelshift.local` | `MANAGER` | `true` | Active manager |
| `INACT1` | `bb1bd435-fc69-4bbc-9ebb-10f58a34ee10` | `inactive01@fuelshift.local` | `ATTENDANT` | `false` | Pre-deactivation unexpired `ES256` JWT captured, then deactivated cleanly via `UPDATE public.profiles SET is_active = false` + `PROFILE_DEACTIVATED` audit |
| `NOP1` | `2abc0aa7-14bb-4935-9d5c-3edb45980064` | `noprofile01@fuelshift.local` | *(none)* | N/A | Valid `auth.users` row with spoofed `role = "MANAGER"` metadata, no `public.profiles` row |

**Safe Cleanup Without Bypassing Security Guards:** `private.guard_profile_mutation()` unconditionally rejects `DELETE ON public.profiles` and dependent FKs enforce `ON DELETE RESTRICT`. Test accounts and shift records in `tmp/local-supabase` are cleaned up solely via disposable stack reset/destruction (`db reset --no-seed --yes` / `stop --no-backup`), keeping every trigger and constraint enabled (`tgenabled = 'O'`).

## 2. Phase 2 — JWT & Authentication Verification Results (Re-verified Post-Fix)

| Test ID | Objective | Role & Auth State | Method & Endpoint | Expected Result | Actual Result | DB State Verification | Run Window | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **M1B-AUTH-01** | Valid `ATTENDANT` login & DB-backed profile retrieval ignoring `user_metadata.role="MANAGER"` | `ATT1` (`ES256` GoTrue JWT) | `POST /auth/v1/token?grant_type=password` → `POST /rest/v1/rpc/get_my_profile` | Auth `200`; RPC `ok=true`, `role="ATTENDANT"` | Auth `200`; `200 {"ok":true,"data":{"id":"f8975814-...","role":"ATTENDANT","full_name":"Attendant One","is_active":true}}` | `profiles`: `role=ATTENDANT, is_active=true` | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-02** | Valid `MANAGER` login & DB-backed profile retrieval | `MGR1` (`ES256` GoTrue JWT) | `POST /auth/v1/token?grant_type=password` → `POST /rest/v1/rpc/get_my_profile` | Auth `200`; RPC `ok=true`, `role="MANAGER"` | Auth `200`; `200 {"ok":true,"data":{"id":"32162871-...","role":"MANAGER","full_name":"Manager One","is_active":true}}` | `profiles`: `role=MANAGER, is_active=true` | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-03** | Invalid password rejection | `attendant01@fuelshift.local` + wrong password | `POST /auth/v1/token?grant_type=password` | HTTP `400`, no `access_token` | `400`, `0` token issued | `0` Auth sessions / `0` DB changes | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-04** | Missing JWT (`anon` key only) denied on RPCs & tables | `ANON` | `POST /rest/v1/rpc/get_my_profile` & `GET /rest/v1/profiles` | `401 / 42501 permission denied`; `0` rows | Both rejected `401` (`42501 permission denied`) | `anon` holds `0` table/RPC privileges | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-05** | Malformed JWT & `alg=none` JWT rejection | `not.a.valid.jwt` & unsigned `alg=none` token | `POST /rest/v1/rpc/get_my_profile` & `set_threshold` | `401 PGRST301` | Both `401 PGRST301` | Rejected before SQL; `0` DB changes | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-06** | Expired JWT rejection | Signed `HS256` JWT (`exp = now - 60s`) | `POST /rest/v1/rpc/get_my_profile` | `401 PGRST303 JWT expired` | `401 {"code":"PGRST303","message":"JWT expired"}` | Rejected before SQL | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-07** | Invalid subject claim variants (`no sub`, `non-UUID sub`, `NOP1`, `INACT1` pre-deactivation JWT) | `HS256` variants + `NOP1` + `INACT1` | `POST /rest/v1/rpc/get_my_profile` | `UNAUTHENTICATED` (`no sub`), `400/22P02` (`bad sub`), `FORBIDDEN` (`NOP1`/`INACT1`) | Exact match: `noSub=UNAUTHENTICATED`, `badSub=400/22P02`, `NOP1=FORBIDDEN`, `INACT1=FORBIDDEN` | `0` data leaked; `profiles=4`, `audits=5` | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-08** | Parameter spoofing & JWT `role = "fuelshift_rpc_owner"` claim refusal | `ATT1` extra args + `HS256` `role=fuelshift_rpc_owner` | `POST /rest/v1/rpc/get_my_profile` | `404` on extra args; `403/42501` on `role=fuelshift_rpc_owner` | `extra=404`; `ownerClaim=403 {"code":"42501","message":"permission denied to set role \"fuelshift_rpc_owner\""}` | `authenticator` has `0` membership in `fuelshift_rpc_owner` | Pre-fix + Post-reset | **PASS** |
| **M1B-AUTH-09** | Self-forged `user_metadata.role = "MANAGER"` via GoTrue `PUT /auth/v1/user` + fresh re-login | `ATT1` newly issued GoTrue `ES256` token carrying `user_metadata.role="MANAGER"` | `PUT /auth/v1/user` → `POST /auth/v1/token` → `get_my_profile` & `set_threshold` | DB ignores metadata; `set_threshold` returns `FORBIDDEN` | Fresh token carried `user_metadata.role="MANAGER"`, yet `set_threshold` returned `FORBIDDEN` | `threshold`, `profiles`, `audits`, `ledger` unchanged (`before==after`) | Pre-fix + Post-reset | **PASS** |
