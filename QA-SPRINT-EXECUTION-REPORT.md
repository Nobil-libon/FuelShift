# FuelShift — Final QA Sprint Execution Report (T01–T34)

- **Date:** 2026-12-02
- **Start / Completion:** `11:37:51+05:30` start (`~26 min` elapsed vs `5h 00m` strict budget)
- **Target Stack:** Disposable local Supabase stack (`tmp/local-supabase`, PostgreSQL `17.12`, GoTrue + PostgREST on `127.0.0.1:54321` / `54322`) + Chromium/Edge Playwright (`127.0.0.1:3001`, `360x800` viewport)
- **Production Safety:** **Production Supabase (`myejcmouwulpsmwvbbcz`) was never connected to, migrated, or modified.** All `M001`–`M008` migrations remained untouched after M1B.

## 1. Execution Summary

- **QA Traceability Coverage:** **`34/34 PASS`** across `T01`–`T34` (`0 FAIL`, `0 BLOCKED`, `0 PARTIAL`). See [M7-QA-34-CASE-TRACEABILITY.md](file:///C:/Users/nobil/FuelShift/M7-QA-34-CASE-TRACEABILITY.md).
- **Prioritized Run Outcomes:**
  - **P0 (`T06`, `T15`, `T33`, `T34`):** Verified live PostgreSQL `numeric` half-away-from-zero rounding (`0.005 * 101.00 = 0.51`, total `26656.02`), controlled mid-transaction SQL rollback (`1|4|1|14|8 === 1|4|1|14|8`) with non-transactional identity sequence behavior and same-`request_id` retry success, maximum `100`-nozzle boundary math (`999998999999000.00` sales, `2999999999999.97` collections, `-996998999999000.03` discrepancy -> `APPROVED`) + overrange/malformed scalar refusal (`INVALID_INPUT`), and sole-manager deactivation (`FORBIDDEN` + `DELETE` blocked) with audited alternate manager recovery (`APPROVED|4`).
  - **P1 (`T02`–`T05`, `T07`–`T14`, `T16`, `T18`–`T32`):** Verified duplicate nozzle code refusal (`DUPLICATE_CODE`), `100`-nozzle ceiling (`NOZZLE_LIMIT`), zero active nozzles (`NO_ACTIVE_NOZZLES`), nozzle/baseline locks (`SHIFT_EXISTS`, `BASELINE_LOCKED`), `±100.00`/`±100.01` persisted flags, `10000/12000/4500` exact fixture, mid-shift & returned-shift price/threshold snapshot isolation, all `9` mutation RPC idempotency replay/concurrent/conflict paths, dual-manager approval & submit/save/review races, inactive old-JWT replay rejection, `ATT1`/`ATT2` returned-shift ownership & audited reactivation, anonymous SQL `private` schema refusal, and `11/11` direct table-owner BEFORE-trigger checks (`private.guard_append_only`, `guard_shifts_mutation`, `guard_shift_readings_mutation`, `guard_shift_collections_mutation`, `guard_nozzles_mutation`, `guard_system_settings_mutation`).
  - **P2 (`T01`, `T17` Playwright at `360x800`):** Verified end-to-end manager configuration (threshold, `P01`/`D01`/`P02`, duplicate alert, physical-verification reactivation dialog), cross-role route guards (`/unauthorized`), Attendant 1 open/preview/save/reload/submit, Attendant 2 isolation, Manager return with remark -> Attendant fix & resubmit -> Manager permanent approval -> history & audit log pages, zero page/console errors, and `17/17` screens fitting `scrollWidth === 360`.

## 2. Mobile Defect Found & Fixed

- During the initial `360px` Playwright sweep, `/manager/config` with populated nozzles reported `scrollWidth = 424` (`> 360`) caused by an absolutely positioned `<label className="sr-only">` placed inside the horizontally scrollable nozzle table columns (`x > 412px`).
- Replacing `<label className="sr-only">` with `aria-label` on the corresponding inputs in [station-config-panel.tsx](file:///C:/Users/nobil/FuelShift/src/features/config/components/station-config-panel.tsx) and [shift-draft-workspace.tsx](file:///C:/Users/nobil/FuelShift/src/features/shifts/components/shift-draft-workspace.tsx) resolved the horizontal overflow across all `17/17` screens (`scrollWidth === 360`).

## 3. Clean Shutdown & Post-Edit Final Verification Checklist

*(Executed after all final code & documentation edits with `NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA` unset and disposable `tmp/local-supabase` stopped cleanly.)*

1. Migration static/AST/hash validators (`check-m001-runner.mjs` through `check-m008-grants.mjs`)
2. Unit/Contract suite (`npm run test` — `31/31` expected)
3. Lint (`npm run lint`)
4. Typecheck (`npm run typecheck`)
5. Production build (`npm run build`) + client `.next/static` bundle inspection (confirming zero local-QA URLs or server secrets leaked)
6. Existing Playwright offline E2E (`npx playwright test tests/e2e/offline-shell.spec.ts`)
