# FuelShift — M7 Release Readiness & Final QA Gate Report

- **Date:** 2026-12-02
- **Repository:** `C:\Users\nobil\FuelShift` (`https://github.com/Nobil-libon/FuelShift`, `main`)
- **Production Database Status:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was strictly untouched. Only `M001` exists on production; M002–M008 were never pushed or executed remotely.**

## 1. Explicit Release Recommendation

**MVP FUNCTIONALLY & SECURITY-VALIDATED ON DISPOSABLE LOCAL STACK (`34/34` QA CASES PASSED). READY FOR INDEPENDENT SIGN-OFF & AUTHORIZED PRODUCTION ROLLOUT WINDOW — DO NOT PUSH TO PRODUCTION WITHOUT EXPLICIT OPERATOR APPROVAL.**

All five verification categories (Static SQL/AST/Build checks, Unit/Contract tests, Mocked simulations, Live Disposable PostgreSQL 17 runtime + concurrency + trigger harness, and Real `360px` Chromium/Edge Playwright E2E + M1B live JWT/RLS acceptance) now have clean, post-final-edit passing evidence. Production (`myejcmouwulpsmwvbbcz`) remains intentionally untouched.

## 2. Exact Verification Breakdown Across All Five Categories

| Category | Scope Executed | Latest Result | Evidence Artifacts |
| :--- | :--- | :--- | :--- |
| **1. Static Code & SQL Validation** | `7/7` migration AST/hash validators (`check-m001`..`check-m008`), `npm run lint`, `npm run typecheck`, clean production `npm run build`, `.next/static` chunk & secret scan | **PASSED (0 errors)** | Verified in final sprint check (`QA-SPRINT-EXECUTION-REPORT.md`) |
| **2. Unit & Contract Tests** | `npm test` (`tsx --test tests/unit/*.test.ts`) covering auth profile parsing, local-QA production config gate, decimal tie rounding, Zod schemas, Phase 8 reactivation UI, M008 ACL invariants, SQL defect regressions | **PASSED (`31/31`, `0` skipped)** | `tests/unit/*.test.ts` |
| **3. Mocked Integration & Simulations** | `m3-opening.test.ts`, `m4-draft-reconciliation.test.ts`, `m5-review-approval.test.ts`, `m6-integration.test.ts` | **PASSED** | `tests/unit/m3`..`m6` |
| **4. Live PostgreSQL 17 Runtime Tests** | Disposable `tmp/local-supabase` (`M001`–`M008` applied): `T02`–`T16`, `T18`–`T34` (`0.005*101=0.51`, 100-nozzle ceiling, max `999998999999000.00` bounds, mid-tx rollback + retry recovery, `11/11` direct trigger tamper checks, all `9` mutation RPC concurrent/conflict idempotency checks, dual-manager approval race, last-manager recovery) | **PASSED (`34/34` QA traceability coverage)** | [M7-QA-34-CASE-TRACEABILITY.md](file:///C:/Users/nobil/FuelShift/M7-QA-34-CASE-TRACEABILITY.md), [QA-SPRINT-EXECUTION-REPORT.md](file:///C:/Users/nobil/FuelShift/QA-SPRINT-EXECUTION-REPORT.md) |
| **5. Real Authenticated Supabase E2E & Offline E2E** | M1B live JWT/RLS acceptance (`15/15`) + live `360x800` Playwright end-to-end manager/attendant workflow (`17/17` views `scrollWidth === 360`, `0` console/page errors, reload persistence) + `offline-shell.spec.ts` | **PASSED** | [M1B-TEST-EXECUTION-EVIDENCE.md](file:///C:/Users/nobil/FuelShift/M1B-TEST-EXECUTION-EVIDENCE.md), [QA-SPRINT-EXECUTION-REPORT.md](file:///C:/Users/nobil/FuelShift/QA-SPRINT-EXECUTION-REPORT.md) |

## 3. Defects Discovered & Narrow Fixes Applied During QA Sprint

1. **`360px` Horizontal Overflow in Nozzle Configuration Table (`scrollWidth: 424`):**
   - **Cause:** `<label htmlFor="price-..." className="sr-only">` rendered inside an `overflow-x-auto` table cell (`Position` column beyond `412px`) created an absolutely positioned box escaping the scroll wrapper and expanding document `scrollWidth` to `424px`.
   - **Fix:** Replaced `<label className="sr-only">` in [station-config-panel.tsx](file:///C:/Users/nobil/FuelShift/src/features/config/components/station-config-panel.tsx) and [shift-draft-workspace.tsx](file:///C:/Users/nobil/FuelShift/src/features/shifts/components/shift-draft-workspace.tsx) with direct `aria-label` attributes on the `<input>` controls. Verified `scrollWidth === 360` across all `17/17` screens.
2. **Local Disposable E2E Configuration Gate (No Production Risk):**
   - **Cause:** `getPublicConfig()` strictly rejected non-production URLs, blocking local Playwright testing against `http://127.0.0.1:54321`.
   - **Fix:** Added a strictly scoped local-QA gate in [config.ts](file:///C:/Users/nobil/FuelShift/src/lib/supabase/config.ts) permitting `http://127.0.0.1:54321` **only** when both `NODE_ENV !== "production"` and `NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA === "1"` are true (stripped cleanly from production webpack bundles and unit-tested in [m7-security-qa.test.ts](file:///C:/Users/nobil/FuelShift/tests/unit/m7-security-qa.test.ts)).

## 4. Remaining Production Rollout Steps (Requires Explicit Operator Authorization)

1. Obtain explicit operator approval for production deployment (`myejcmouwulpsmwvbbcz`).
2. Back up production database, execute `M002`–`M008` in order on production, verify catalog/ACLs, provision initial real manager/attendant accounts with `PROFILE_PROVISIONED` audit logs, and run smoke verification against the production deployment URL.
