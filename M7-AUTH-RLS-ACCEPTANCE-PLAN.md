# FuelShift — M7 M1B Authentication & RLS Acceptance Plan

- **Date:** 2026-12-02
- **Current M1B Status:** **BLOCKED** (Not executed against production `myejcmouwulpsmwvbbcz` or a live database.)
- **Production Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.**

## 1. Root Cause of M1B Blockage (Preserving Immutability)

In `20261201000100_m001_foundation.sql`:
1. `private.guard_profile_mutation()` enforces `BEFORE UPDATE OR DELETE ON public.profiles` raising `'profile deletion is prohibited'`.
2. Foreign keys across `public.nozzles(created_by)`, `public.shifts(attendant_id, reviewed_by)`, `public.shift_audit_logs(actor_id)`, and `private.mutation_requests(actor_id)` use `ON DELETE RESTRICT`.
3. Creating temporary test users directly inside **production** (`myejcmouwulpsmwvbbcz`) cannot be deleted cleanly without violating profile deletion immutability (`guard_profile_mutation`) or polluting production Auth/profiles. **Weakening or bypassing `guard_profile_mutation` is strictly prohibited.**

## 2. Safe Non-Production Execution Options

1. **Preferred — Disposable Local Supabase (`supabase start` with Docker Desktop):** Resettable local PostgreSQL 17 + GoTrue Auth container where synthetic test accounts (`attendant01@example.com`, `attendant02@example.com`, `manager01@example.com`, `manager02@example.com`) are provisioned, tested across M001–M008, and discarded cleanly. *(Blocked locally today because Docker Desktop Linux Engine daemon is offline.)*
2. **Alternative — Dedicated Non-Production Staging/Test Supabase Project:** Separate project ref explicitly allowlisted in local test scripts with retention/deactivation policy (deactivate demo test profiles rather than bypassing delete guards). Never create accounts in production for automated tests.

## 3. Mandatory M1B & Security Acceptance Test Cases (To Execute When Environment Available)

| Case | Scenario | Expected Enforcement |
| :--- | :--- | :--- |
| **A01** | Valid `ATTENDANT` JWT -> `get_my_profile()` & `public.profiles` `SELECT` | Reads own active profile only; foreign profile UUID returns 0 rows / denied |
| **A02** | Valid `MANAGER` JWT -> `get_my_profile()` & `public.profiles` `SELECT` | Reads own profile + staff profiles including inactive via RLS |
| **A03** | Missing JWT `sub` (`anon` role) on all 20 public RPCs + tables | Gateway/PG `42501 permission denied` on ungranted functions & tables; 0 rows / 0 writes |
| **A04** | Malformed/non-UUID JWT `sub` or non-existent `profiles` row (`T21`) | `UNAUTHENTICATED` or `FORBIDDEN`; 0 data, 0 mutations |
| **A05** | Deactivated (`is_active = false`) user with valid unexpired JWT (`T22`) | Immediate `FORBIDDEN` on reads, previews, mutations, and ledger replays |
| **A06** | Expired Auth JWT / signed-out session | Server redirects `/attendant` & `/manager` -> `/login`; RPC calls reject |
| **A07** | Client role spoofing (`auth.users.raw_user_meta_data` `role = "MANAGER"`) (`T23`) | Ignored by `private.active_role()` & `parseProfile()`; attendant stays locked out of `/manager` and manager RPCs |
| **A08** | Cross-attendant `get_shift_detail`, `get_shift_audit`, `save_shift_draft`, `submit_shift` | Uniform `NOT_FOUND` (zero enumeration) and 0 audit/reading rows leaked |
| **A09** | Attendant calling manager RPCs (`set_threshold`, `create_nozzle`, `get_manager_pending_reviews`, `return_shift`, `approve_shift`) | `FORBIDDEN` returned inside SQL function after `private.active_role()` check |
| **A10** | Manager calling attendant-only RPCs (`open_shift`, `preview_*`, `save_shift_draft`, `submit_shift`) | `FORBIDDEN` returned inside SQL function |
| **A11** | Authenticated caller direct `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` on any table | PostgreSQL `42501 permission denied` via revoked table grants |
| **A12** | Authenticated caller executing any of the 23 internal `private.*` helpers/triggers or reading `private.mutation_requests` | PostgreSQL `42501 permission denied` |
