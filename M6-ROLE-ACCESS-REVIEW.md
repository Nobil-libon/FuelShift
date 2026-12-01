# FuelShift — M6 Role & Access Control Review

- **Date:** 2026-12-02
- **Scope:** Authentication guards, Next.js middleware/proxy, protected layouts/pages, server actions, RPC boundary callers, and M007 SQL reads
- **M6 Commits:** `9fb5703`, `36117ba`, `1318ad1`
- **Production Status:** **Production Supabase was not modified. M001 remains the only deployed FuelShift migration.**

## 1. Authentication & Session Enforcement

- **Proxy / Response Cache Protection ([proxy.ts](file:///C:/Users/nobil/FuelShift/src/proxy.ts)):** Refreshes cookies on `/`, `/login`, `/unauthorized`, `/attendant/:path*`, and `/manager/:path*` and attaches `Cache-Control: private, no-store, max-age=0`.
- **Trusted Server-Side Profile Resolution ([session.ts](file:///C:/Users/nobil/FuelShift/src/lib/auth/session.ts)):** Calls `supabase.auth.getUser()` followed by `supabase.rpc("get_my_profile")` validated with `parseProfile(data, user.id)`.
  - Missing config or unauthenticated/expired session -> redirects to `/login`.
  - Missing or inactive profile -> redirects to `/login?error=access`.
  - Role mismatch (`requireRole("ATTENDANT")` vs `requireRole("MANAGER")`) -> redirects to `/unauthorized`.
  - Client-supplied `user_metadata` roles or non-application role values (e.g., `"ADMIN"`) are rejected fail-closed (`parseProfile` accepts `"ATTENDANT"` and `"MANAGER"` with `is_active: true` and `id === user.id` only).

## 2. Server Action & Route Authorization Matrix

| Surface | Gate Enforced | Direct Table Writes |
| :--- | :--- | :--- |
| `(protected)/layout.tsx` | `requireProfile()` | None |
| `(protected)/attendant/**` (layout + 5 pages) | `requireRole("ATTENDANT")` | None |
| `(protected)/manager/**` (layout + 6 pages) | `requireRole("MANAGER")` | None |
| `src/features/config/actions.ts` (5 actions) | `getPublicConfig()` + `requireRole("MANAGER")` | None |
| `src/features/shifts/actions.ts` attendant mutations (`openShiftAction`, `previewMeterSalesAction`, `previewReconciliationAction`, `saveShiftDraftAction`, `submitShiftAction`, `fetchAttendantNozzlesAction`) | `getPublicConfig()` + `requireRole("ATTENDANT")` | None |
| `src/features/shifts/actions.ts` manager mutations & review reads (`fetchManagerPendingReviewsAction`, `fetchManagerShiftReviewDetailAction`, `returnShiftAction`, `approveShiftAction`) | `getPublicConfig()` + `requireRole("MANAGER")` | None |
| `src/features/shifts/actions.ts` dual-role reads (`fetchDashboardAction`, `fetchStationAvailabilityAction`, `fetchCurrentShiftAction`, `fetchShiftDetailAction`, `fetchShiftAuditAction`, `fetchShiftHistoryAction`) | `getPublicConfig()` + `requireProfile()`, scoped inside PostgreSQL `SECURITY DEFINER` RPCs | None |

## 3. Security Findings & Constraints Upheld

1. **Zero direct Supabase table mutations:** Automated verification across `src/` confirms zero `.insert()`, `.update()`, `.delete()`, or `.upsert()` calls against application tables.
2. **Zero browser/client secrets:** Automated scan confirms zero `service_role` keys, JWT tokens, or `PGPASSWORD` references in `src/`.
3. **Zero client-side financial calculation authority:** Financial computations remain exclusively in PostgreSQL `NUMERIC`; frontend components display fixed-scale decimal strings and classify shortage/excess/exact exclusively from server-returned `discrepancy` strings.
4. **Idempotency & Concurrency:** Mutation forms maintain deterministic per-intent UUID `requestId` keys (`crypto.randomUUID()`) rather than minting new UUIDs on retries of unchanged payloads, and pass `p_expected_version` for draft/submit/return/approve mutations.
5. **Runtime Blockers Preserved:** No premature `EXECUTE` grants were added to M002–M007; production `myejcmouwulpsmwvbbcz` retains M001 only. Actual Supabase JWT authentication and PostgreSQL runtime execution require M7 / security-completion deployment.
