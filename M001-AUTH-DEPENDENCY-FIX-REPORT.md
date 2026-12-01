# M001 Auth Dependency Fix Verification Report

**Verdict (Local Validation): `PASS`** — Local patch integrity, SQL syntax/AST, CLI 3.4.0 statement splitting, security invariants, unit tests, ESLint, and TypeScript typecheck pass against the already-patched migration. **Hosted execution and real-user JWT acceptance remain UNVERIFIED.**

- **Verification date:** 2026-12-01 (Asia/Calcutta)
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Target project:** `myejcmouwulpsmwvbbcz` (verified via `supabase\.temp\project-ref`; no remote SQL or deployment commands executed)
- **Git status:** Not a Git repository (`git status` returned `fatal: not a git repository`); verified using direct file comparison and SHA256 hashes.

---

## 1. Baseline & Current Migration SHA256 Verification

| File | Role | Line Endings / Size | SHA256 |
| --- | --- | --- | --- |
| `tmp/auth-dependency-fix/before.sql` | Preserved pre-fix baseline | LF / 8,142 chars | `9F1AE23E464CCE0DA258B40DAEB9B24A1A72AF0F1222CFD5C397CF9A4F8EDE4B` |
| `supabase/migrations/20261201000100_m001_foundation.sql` | Current patched migration | LF / 8,830 chars | `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` |

- `tmp/auth-dependency-fix/before.sql` matches the reviewed SHA256 recorded in `M001-FINAL-EXECUTION-READINESS.md` (`9F1AE23E464CCE0DA258B40DAEB9B24A1A72AF0F1222CFD5C397CF9A4F8EDE4B`).
- `supabase/migrations/20261201000100_m001_foundation.sql` matches `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629` and was **not** modified or restored.

---

## 2. Independent Exact Diff Verification

Independent comparison via `git diff --no-index -- tmp/auth-dependency-fix/before.sql supabase/migrations/20261201000100_m001_foundation.sql` matches `tmp/auth-dependency-fix/exact.diff` and confirms **only** the approved Auth dependency correction was applied:

```diff
diff --git "a/tmp\\auth-dependency-fix\\before.sql" "b/supabase\\migrations\\20261201000100_m001_foundation.sql"
index f989475..1e02084 100644
--- "a/tmp\\auth-dependency-fix\\before.sql"
+++ "b/supabase\\migrations\\20261201000100_m001_foundation.sql"
@@ -47,8 +47,6 @@ REVOKE ALL ON TYPE public.role FROM PUBLIC, anon, authenticated, service_role;
 GRANT USAGE ON TYPE public.role TO authenticated, fuelshift_rpc_owner;
 GRANT SELECT ON public.profiles TO authenticated, fuelshift_rpc_owner;
 GRANT USAGE ON SCHEMA private TO authenticated, fuelshift_rpc_owner;
-GRANT USAGE ON SCHEMA auth TO fuelshift_rpc_owner;
-GRANT EXECUTE ON FUNCTION auth.uid() TO fuelshift_rpc_owner;
 
 -- Temporary installation privileges for ownership transfer; all removed below.
 GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
@@ -61,7 +59,12 @@ CREATE FUNCTION private.active_role() RETURNS public.role
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
 AS $$
   SELECT p.role FROM public.profiles AS p
-  WHERE p.id = auth.uid() AND p.is_active = true
+  WHERE p.id = (
+  COALESCE(
+    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
+    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
+  )::pg_catalog.uuid
+) AND p.is_active = true
 $$;
 REVOKE ALL ON FUNCTION private.active_role() FROM PUBLIC, anon, authenticated, service_role;
 GRANT EXECUTE ON FUNCTION private.active_role() TO authenticated;
@@ -69,7 +72,12 @@ GRANT EXECUTE ON FUNCTION private.active_role() TO authenticated;
 CREATE POLICY profiles_authenticated_read ON public.profiles
   FOR SELECT TO authenticated
   USING (private.active_role() IS NOT NULL
-         AND (id = auth.uid() OR private.active_role() = 'MANAGER'::public.role));
+         AND (id = (
+  COALESCE(
+    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
+    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
+  )::pg_catalog.uuid
+) OR private.active_role() = 'MANAGER'::public.role));
 
 -- Administrative updates may change name/active state, never identity/role/time.
 -- There is no DELETE grant or provisioning endpoint in M001.
@@ -98,11 +106,21 @@ AS $$
 DECLARE
   v_profile public.profiles%ROWTYPE;
 BEGIN
-  IF auth.uid() IS NULL THEN
+  IF (
+  COALESCE(
+    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
+    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
+  )::pg_catalog.uuid
+) IS NULL THEN
     RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED', 'message', 'Authentication required');
   END IF;
   SELECT * INTO v_profile FROM public.profiles
-    WHERE id = auth.uid() AND is_active = true;
+    WHERE id = (
+  COALESCE(
+    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
+    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
+  )::pg_catalog.uuid
+) AND is_active = true;
   IF NOT FOUND THEN
     RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
   END IF;
```

- **Removed ineffective grants:** `GRANT USAGE ON SCHEMA auth TO fuelshift_rpc_owner;` and `GRANT EXECUTE ON FUNCTION auth.uid() TO fuelshift_rpc_owner;` (0 remaining).
- **Reverse reconstruction check:** Replacing the four JWT expressions in the current migration with `auth.uid()` and reinserting the two grants reproduces `tmp/auth-dependency-fix/before.sql` byte-for-byte.
- **Unchanged invariants:** Opening `DO $$` assertion block, `fuelshift_rpc_owner` role attributes (`NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`), `public.role` (`ATTENDANT`, `MANAGER`), `private` schema, 7 `ALTER DEFAULT PRIVILEGES` statements, `public.profiles` schema + `REFERENCES auth.users(id) ON DELETE RESTRICT`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, `profiles_owner_read` and `profiles_authenticated_read` policies, `private.guard_profile_mutation()` (`SECURITY INVOKER SET search_path = ''`) and `BEFORE UPDATE OR DELETE` trigger, both `SECURITY DEFINER SET search_path = ''` functions, temporary `GRANT`/`REVOKE` membership and `CREATE` privilege cleanup, ownership-transfer ordering (after grants and trigger creation), and closing Option A membership/isolation `DO $$` block are unchanged.

---

## 3. Four Call-Site & Statement Count Verification

- **Runtime `auth.uid()` references remaining:** `0` (`auth.users(id)` FK in `CREATE TABLE public.profiles` remains `1` reference, as intended).
- **Ineffective Auth schema/function grants remaining:** `0`.
- **Approved JWT claim expression occurrences:** `4`:
  1. `private.active_role()` (`lines 62–67`) — `WHERE p.id = (...) AND p.is_active = true`
  2. `profiles_authenticated_read` policy (`lines 75–80`) — `USING (... AND (id = (...) OR ...))`
  3. `public.get_my_profile()` (`lines 109–114`) — `IF (...) IS NULL THEN ...`
  4. `public.get_my_profile()` (`lines 118–123`) — `WHERE id = (...) AND is_active = true;`
- **Top-level SQL statement count:** **`39`** (reduced from `41` in `before.sql` solely by removing statements 21 and 22). Confirmed independently by both `pgsql-parser` (PostgreSQL grammar `180006`) and Supabase CLI `3.4.0` (`ac6b3b6b68d76e1a70d5f9b0073fea7524b80374`) `splitAndTrim` + `migration-apply.ts` classification (`0` transaction control statements, `0` pipeline-incompatible statements).

---

## 4. JWT Claim Expression Security Analysis

Approved expression in all four call sites:

```sql
(
  COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
  )::pg_catalog.uuid
)
```

Comparison against the live project's `auth.uid()` definition recorded in `M001-FINAL-EXECUTION-READINESS.md`:

```sql
select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
```

1. **Precedence (`request.jwt.claim.sub`):** Evaluated as the first argument to `COALESCE`. When non-empty, `NULLIF(..., '')` returns the setting text and `COALESCE` short-circuits before evaluating `request.jwt.claims`.
2. **Fallback (`request.jwt.claims`):** When `request.jwt.claim.sub` is unset (`NULL` via `missing_ok = true`) or empty (`''` converted to `NULL` by `NULLIF`), `COALESCE` evaluates `NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'`.
3. **Missing or empty claims:** Both settings use `missing_ok = true` and `NULLIF(..., '')`, so unset or empty settings evaluate to `NULL`, casting cleanly to `NULL::pg_catalog.uuid`. Consequently:
   - `private.active_role()` returns `NULL`.
   - `profiles_authenticated_read` fails `private.active_role() IS NOT NULL`.
   - `public.get_my_profile()` returns `{"ok": false, "code": "UNAUTHENTICATED", "message": "Authentication required"}`.
4. **Malformed JSON or UUID:**
   - If `request.jwt.claim.sub` is empty/unset and `request.jwt.claims` contains non-empty malformed JSON, `::pg_catalog.jsonb` raises an invalid JSON error (fail-closed).
   - If the selected `sub` value is non-empty and not a valid UUID, `::pg_catalog.uuid` raises an invalid input syntax error (fail-closed; no access is granted).
5. **Trusted boundary:** Reads PostgREST transaction-local JWT settings (`request.jwt.claim.sub`, `request.jwt.claims`), not user-editable `user_metadata` or `public.profiles` fields.
6. **`SECURITY DEFINER` with `SET search_path = ''`:** `pg_catalog.current_setting`, `pg_catalog.jsonb`, and `pg_catalog.uuid` are schema-qualified to `pg_catalog`; `COALESCE`, `NULLIF`, and `jsonb ->> text` resolve via `pg_catalog` without `search_path` exposure or `auth` schema privileges for `fuelshift_rpc_owner`.
7. **Authenticated RLS policy (`profiles_authenticated_read`):** Executes under `authenticated` alongside `private.active_role()`, using the identical caller UUID expression with no `auth` schema call.

---

## 5. Fresh Local Validation Commands & Actual Outputs

All checks below were executed fresh against the current workspace using `tmp/tooling/node_modules/node/bin/node.exe` (`v24.23.0`).

### 5.1 File hashes & diff
- **Command:** `Get-FileHash -Path "tmp\auth-dependency-fix\before.sql", "supabase\migrations\20261201000100_m001_foundation.sql" -Algorithm SHA256 | Format-List`
- **Exit code:** `0`
- **Output:**
  - `tmp\auth-dependency-fix\before.sql`: `9F1AE23E464CCE0DA258B40DAEB9B24A1A72AF0F1222CFD5C397CF9A4F8EDE4B`
  - `supabase\migrations\20261201000100_m001_foundation.sql`: `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`

### 5.2 SQL Parser & Reverse Reconstruction (`pgsql-parser` grammar 180006)
- **Command:** `node tmp/auth-dependency-fix/verify.cjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: exact reverse reconstruction proves only two removals and four approved expression replacements.
PASS: final assertions byte-identical; no auth.uid or Auth schema grants; four exact expressions.
PASS: PostgreSQL parser grammar 180006: 39 top-level statements, standalone JWT SELECT and active_role SQL body parsed.
Parser exports: loadModule, parse, parseSync, deparse, deparseSync
```

### 5.3 Inner PL/pgSQL Predicate Parsing & Structural Invariant Check
- **Commands:** Inline Node scripts parsing extracted inner `get_my_profile()` SQL predicates with `pgsql-parser` and checking all M001 security invariants.
- **Exit code:** `0`
- **Output:**
```text
PASS: inner SQL predicate & NULL check from get_my_profile parsed cleanly under PostgreSQL grammar.
Line endings: before=LF (8142 chars), after=LF (8830 chars)
Exact expression matches: 4
PASS: Role flags
PASS: Enum roles
PASS: Private schema
PASS: 7 default privs
PASS: Enable & Force RLS
PASS: active_role definer empty path
PASS: guard_profile_mutation invoker empty path
PASS: get_my_profile definer empty path
PASS: Temp grant/revoke intact
PASS: Temp CREATE grant/revoke intact
PASS: Final DO block identical
PASS: First DO block identical
PASS: Ownership order intact
```

### 5.4 Supabase CLI 3.4.0 Statement Splitter & Ownership-Order Check
- **CLI version / source commit check:** `supabase.cmd --version` -> `3.4.0`; `git -C tmp/cli/source rev-parse HEAD` -> `ac6b3b6b68d76e1a70d5f9b0073fea7524b80374`
- **Command:** `node tmp/auth-dependency-fix/check-runner.mjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: CLI 3.4.0 splitter classified 39 M001 statements; no transaction control or pipeline split; 7 default protections, 1 table, 3 functions, 2 fixed-path definers.
PASS: grants and trigger creation precede ownership transfer.
```

### 5.5 Unit Tests, ESLint, and TypeScript Typecheck
- **Commands:** `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck` (with `NEXT_TELEMETRY_DISABLED=1`)
- **Exit code:** `0` for all three commands
- **Output:**
```text
=== npm.cmd test ===

> fuelshift@0.1.0 test
> tsx --test tests/unit/*.test.ts

✔ active profiles accept only the verified caller and the two application roles (2.5797ms)
✔ missing, inactive, malformed, foreign, and metadata-only identities fail closed (0.3943ms)
✔ configuration rejects other projects, missing keys, and secret keys (0.3124ms)
ℹ tests 3
ℹ suites 0
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1106.2564
=== npm.cmd run lint ===

> fuelshift@0.1.0 lint
> eslint src tests

=== npm.cmd run typecheck ===

> fuelshift@0.1.0 typecheck
> next typegen && tsc --noEmit

Generating route types...
✓ Types generated successfully
```

---

## 6. Failed or Unavailable Checks

1. **Pre-fix repository runner check (`scripts/check-m001-runner.mjs`) — FAIL (expected stale assertion):**
   - **Command:** `node scripts/check-m001-runner.mjs`
   - **Exit code:** `1`
   - **Output:** `AssertionError [ERR_ASSERTION]: assert.ok(statements.length > 40)` at `scripts/check-m001-runner.mjs:20:8`.
   - **Cause:** `scripts/check-m001-runner.mjs` still encodes the pre-fix 41-statement threshold (`> 40`), whereas the approved fix reduces the statement count to `39` (verified by `tmp/auth-dependency-fix/check-runner.mjs`). Not edited per read-only boundary.
2. **PL/pgSQL procedural body runtime execution — UNVERIFIED locally:**
   - `pgsql-parser` (`libpg_query`) parses top-level SQL DDL/queries and SQL-language bodies (`private.active_role()`), plus extracted inner SQL predicates, but does not execute or deeply compile PL/pgSQL procedural control flow inside `DO $$ ... $$`, `private.guard_profile_mutation()`, or `public.get_my_profile()`.
3. **Playwright E2E (`tests/e2e/offline-shell.spec.ts`) — NOT RUN / UNVERIFIED** in this verification pass.
4. **Hosted database execution & real-user JWT tests — UNVERIFIED** (prohibited in this task).

---

## 7. Remaining Hosted Verification Requirements

Before treating M001 as production-accepted on `myejcmouwulpsmwvbbcz`:

1. Execute M001 only under explicit deployment approval in a single transaction as `postgres` (with no Vault side effects, seeds, or custom-role files).
2. Confirm in live catalogs that:
   - `fuelshift_rpc_owner` has all 7 restrictive flags, Option A membership (`postgres` member, `supabase_admin` grantor, `ADMIN=true`, `SET=false`, `INHERIT=false`, count = `1`), and zero outgoing memberships.
   - `private.active_role()`, `private.guard_profile_mutation()`, and `public.get_my_profile()` are owned by `fuelshift_rpc_owner` with `search_path=''` and no `auth` schema dependency.
3. Run live hosted JWT acceptance tests verifying:
   - Unauthenticated / `anon` calls (`request.jwt.claim.sub` and `request.jwt.claims` missing/empty) return `UNAUTHENTICATED` on `get_my_profile()` and 0 rows on `public.profiles`.
   - Inactive profile (`is_active = false`) or missing profile returns `FORBIDDEN` on `get_my_profile()` and 0 rows on `public.profiles`.
   - Active `ATTENDANT` JWT (`sub` via `request.jwt.claim.sub` and fallback `request.jwt.claims`) sees only their own profile via `get_my_profile()` and `SELECT` on `public.profiles`.
   - Active `MANAGER` JWT can `SELECT` staff profiles via `profiles_authenticated_read` while `get_my_profile()` returns only the caller's own profile.
   - Malformed JSON in `request.jwt.claims` (when `request.jwt.claim.sub` is empty) and malformed UUID in `sub` raise errors fail-closed without granting access.
   - Direct `INSERT`, `UPDATE`, and `DELETE` attempts as `anon` / `authenticated` fail, and `guard_profile_mutation` blocks `DELETE` and `id`/`role`/`created_at` changes.

---

## 8. Final Verdict

- **Local validation:** **`PASS`** — `supabase/migrations/20261201000100_m001_foundation.sql` (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`) matches `tmp/auth-dependency-fix/before.sql` (`9F1AE23E464CCE0DA258B40DAEB9B24A1A72AF0F1222CFD5C397CF9A4F8EDE4B`) with **only** the two approved Auth `GRANT` removals and four approved JWT expression replacements; 39 statements parse and split cleanly, and unit tests, lint, and typecheck pass (noting the stale `> 40` assertion in `scripts/check-m001-runner.mjs`).
- **Hosted execution & real-user JWT acceptance:** **UNVERIFIED**.
