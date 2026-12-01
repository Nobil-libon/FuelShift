# M1B Authenticated Security Acceptance Report

**Overall Status: `BLOCKED` (Stopped Before Creating Test Accounts/Profiles — Zero Mutations Performed)**

Before creating any temporary test accounts or profiles on production (`myejcmouwulpsmwvbbcz`), pre-execution inspection identified a **cleanup blocker** caused by M001's intentional immutability/delete-prohibition design. Per the safety instruction (*"If any test requires changing production security configuration or cannot be performed safely, stop and report the blocker. Do not improvise."*), execution stopped immediately without creating test users or altering production state.

- **Date:** 2026-12-01 (Asia/Calcutta)
- **Remote inspection timestamp (UTC):** `2026-12-01 15:20:22.137838+00`
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production)
- **Production mutation count:** `0` (no `auth.users`, `public.profiles`, trigger, policy, or Auth setting was created or modified)

---

## 1. Pre-Execution Production Inspection Results

Read-only inspection via `supabase db query --remote=myejcmouwulpsmwvbbcz --read-only` and `GET /auth/v1/settings` confirmed:

1. **Existing production identities & profiles:**
   - `existing_auth_users_count`: `0`
   - `existing_profiles_count`: `0`
   - `leftover_test_users`: `0`
   - `auth_users_triggers`: `0`
2. **Auth provider settings (`/auth/v1/settings`):**
   - `external.email`: `true`, `disable_signup`: `false`, `mailer_autoconfirm`: `false`.
3. **Trigger & foreign-key cleanup constraints (verified in `M001-POST-EXECUTION-VERIFICATION.md` & live catalog):**
   - `public.profiles.id` enforces `FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE RESTRICT` (`profiles_id_fkey`).
   - `public.profiles` enforces enabled trigger `guard_profile_mutation` (`BEFORE DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.guard_profile_mutation()`).
   - `private.guard_profile_mutation()` executes:
     ```sql
     IF TG_OP = 'DELETE' THEN
       RAISE EXCEPTION 'profile deletion is prohibited';
     END IF;
     ```
   - `postgres` is not a superuser (`postgres_is_super: false`) and cannot set `session_replication_role` (`can_set_repl_role: false`, `repl_role: "origin"`).

---

## 2. Exact Blocker

Although creating two temporary `auth.users` rows and two `public.profiles` rows is authorized, **cleaning them up afterward cannot be performed without altering a production security control**:

1. `DELETE FROM public.profiles WHERE ...` is unconditionally rejected by `guard_profile_mutation` (`RAISE EXCEPTION 'profile deletion is prohibited'`), even when executed as `postgres`.
2. Deleting the two `auth.users` rows (`DELETE /auth/v1/admin/users/:id` or SQL `DELETE FROM auth.users`) fails because `public.profiles(id)` references `auth.users(id)` with `ON DELETE RESTRICT` while the profile rows still exist.
3. `SET session_replication_role = 'replica'` is unavailable to `postgres` (`postgres_is_super = false`, `can_set_repl_role = false`).
4. The only ways to delete test rows from `public.profiles` in PostgreSQL on this project would be:
   - Temporarily running `ALTER TABLE public.profiles DISABLE TRIGGER guard_profile_mutation` -> `DELETE` -> `ALTER TABLE public.profiles ENABLE TRIGGER guard_profile_mutation` (which temporarily disables an M001 production security trigger), or
   - `TRUNCATE public.profiles` (an unsafe table-wide operation outside the strict *"Do not delete anything except the two test identities and their associated test data"* rule).

Because both workarounds require altering production trigger configuration or improvising a table-wide `TRUNCATE`, we stopped **before** inserting test accounts or profiles so no orphaned test data was left in production.

---

## 3. Test Case Status

| # | Test Case | Status | Reason |
| --- | --- | --- | --- |
| 1 | Attendant can read their own profile | **BLOCKED** | Halted before creating temporary ATTENDANT user/profile due to cleanup blocker (`guard_profile_mutation` + `ON DELETE RESTRICT`). |
| 2 | Attendant cannot read another user's profile | **BLOCKED** | Halted before creating temporary ATTENDANT/MANAGER users/profiles due to cleanup blocker. |
| 3 | Manager can read staff profiles as permitted by existing policies | **BLOCKED** | Halted before creating temporary MANAGER/ATTENDANT users/profiles due to cleanup blocker. |
| 4 | Inactive users are denied access | **BLOCKED** | Halted before creating temporary test profile due to cleanup blocker. |
| 5 | Missing or malformed JWT claims fail safely | **BLOCKED** | Halted at pre-execution blocker; full M1B acceptance suite not executed. |
| 6 | Direct INSERT, UPDATE, and DELETE against profiles are rejected for application roles | **BLOCKED** | Halted before creating authenticated test accounts due to cleanup blocker. |

---

## 4. Cleanup & M001 Security Invariant Confirmation

- **Temporary accounts created:** `0`
- **Temporary profiles created:** `0`
- **Existing production users affected:** `0` (`existing_auth_users_count = 0`, `existing_profiles_count = 0`)
- **M001 security invariants changed:** None (`RLS`, `FORCE RLS`, policies, grants, roles, triggers, and functions are completely untouched).
- **Secrets exposed:** None.

---

## 5. Options to Unblock Safely

Choose one explicitly approved path before proceeding:

1. **Test on a disposable Supabase preview/staging branch or local stack (Recommended):** Run M001 and M1B authenticated JWT acceptance tests on a non-production database where test data/trigger cleanup does not touch production `public.profiles`.
2. **Explicit authorization for temporary trigger disable during cleanup on `myejcmouwulpsmwvbbcz`:** Explicitly authorize `ALTER TABLE public.profiles DISABLE TRIGGER guard_profile_mutation` strictly for the cleanup `DELETE` of the two test profile IDs followed immediately by `ALTER TABLE public.profiles ENABLE TRIGGER guard_profile_mutation` and post-cleanup read-only verification (`tgenabled = 'O'`, `0` test rows).
