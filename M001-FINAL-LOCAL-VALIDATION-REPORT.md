# M001 Final Local Validation Report

**Verdict (Local Validation): `PASS`** — The stale statement-count assertion in `scripts/check-m001-runner.mjs` was updated to `39`, all six local validation checks pass, and `supabase/migrations/20261201000100_m001_foundation.sql` was **not** modified. **Hosted execution and real-user JWT acceptance remain UNVERIFIED.**

- **Date:** 2026-12-01 (Asia/Calcutta)
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Target project:** `myejcmouwulpsmwvbbcz` (no remote SQL, deployment, or git commands executed)

---

## 1. Exact Script Change & Before/After Diff

- **Modified file (only):** `scripts/check-m001-runner.mjs` (line 20)
- **Root cause:** Line 20 previously asserted `assert.ok(statements.length > 40);`, reflecting the pre-fix 41-statement baseline that included `GRANT USAGE ON SCHEMA auth TO fuelshift_rpc_owner;` and `GRANT EXECUTE ON FUNCTION auth.uid() TO fuelshift_rpc_owner;`. After removing those two ineffective grants in the approved Auth dependency fix, the migration contains exactly **39** top-level statements.
- **Exact change:** Replaced `assert.ok(statements.length > 40);` with `assert.equal(statements.length, 39);`. All other assertions (`hasTransactionControl`, `isPipelineIncompatible`, `-- pg-delta: transaction=false`, 7 `ALTER DEFAULT PRIVILEGES`, 1 `CREATE TABLE `, 3 `CREATE FUNCTION `, 2 `SECURITY DEFINER SET search_path = ''`, `CREATE TYPE public.role`, and grants/trigger creation preceding `OWNER TO fuelshift_rpc_owner`) were preserved intact.

### Before/After Diff (`scripts/check-m001-runner.mjs`)

```diff
--- a/scripts/check-m001-runner.mjs
+++ b/scripts/check-m001-runner.mjs
@@ -17,7 +17,7 @@ assert.ok(begin > 0 && end > begin);
 const classify = load(apply.slice(begin, end), { trimLeadingSqlComments: split.trimLeadingSqlComments });
 const sql = fs.readFileSync('supabase/migrations/20261201000100_m001_foundation.sql', 'utf8');
 const statements = split.splitAndTrim(sql);
-assert.ok(statements.length > 40);
+assert.equal(statements.length, 39);
 assert.equal(statements.filter(classify.hasTransactionControl).length, 0);
 assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0);
 assert.ok(!sql.includes('-- pg-delta: transaction=false'));
```

- **Final diff review:** `git diff --no-index -- scripts/check-m001-runner.mjs tmp/auth-dependency-fix/check-runner.mjs` exited with code `0` (zero differences), confirming only the obsolete statement-count assertion was changed.
- **Additional non-fatal assumption noted (left unchanged):** Line 5 (`const root = 'tmp/cli/source/apps/cli/src/command-internal/';`) assumes the local `tmp/cli/source` Supabase CLI v3.4.0 checkout remains present under `tmp/`. It works in this workspace and was not altered.

---

## 2. Migration SHA256 Verification (Unchanged)

- **SHA256 before script edit:** `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`
- **SHA256 after script edit and full test run:** `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`
- **Confirmation:** `supabase/migrations/20261201000100_m001_foundation.sql` was **not** modified.

---

## 3. Complete Local Validation Results

Executed with `tmp/tooling/node_modules/node/bin/node.exe` (`v24.23.0`) and `NEXT_TELEMETRY_DISABLED=1`:

### 3.1 `node scripts/check-m001-runner.mjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: CLI 3.4.0 splitter classified 39 M001 statements; no transaction control or pipeline split; 7 default protections, 1 table, 3 functions, 2 fixed-path definers.
PASS: grants and trigger creation precede ownership transfer.
```

### 3.2 `node tmp/auth-dependency-fix/verify.cjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: exact reverse reconstruction proves only two removals and four approved expression replacements.
PASS: final assertions byte-identical; no auth.uid or Auth schema grants; four exact expressions.
PASS: PostgreSQL parser grammar 180006: 39 top-level statements, standalone JWT SELECT and active_role SQL body parsed.
Parser exports: loadModule, parse, parseSync, deparse, deparseSync
```

### 3.3 `node tmp/auth-dependency-fix/check-runner.mjs`
- **Exit code:** `0`
- **Output:**
```text
PASS: CLI 3.4.0 splitter classified 39 M001 statements; no transaction control or pipeline split; 7 default protections, 1 table, 3 functions, 2 fixed-path definers.
PASS: grants and trigger creation precede ownership transfer.
```

### 3.4 `npm.cmd test` (`tsx --test tests/unit/*.test.ts`)
- **Exit code:** `0`
- **Output:**
```text
> fuelshift@0.1.0 test
> tsx --test tests/unit/*.test.ts

✔ active profiles accept only the verified caller and the two application roles (2.2998ms)
✔ missing, inactive, malformed, foreign, and metadata-only identities fail closed (0.3206ms)
✔ configuration rejects other projects, missing keys, and secret keys (0.2825ms)
ℹ tests 3
ℹ suites 0
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 938.0955
```

### 3.5 `npm.cmd run lint` (`eslint src tests`)
- **Exit code:** `0`
- **Output:**
```text
> fuelshift@0.1.0 lint
> eslint src tests
```

### 3.6 `npm.cmd run typecheck` (`next typegen && tsc --noEmit`)
- **Exit code:** `0`
- **Output:**
```text
> fuelshift@0.1.0 typecheck
> next typegen && tsc --noEmit

Generating route types...
✓ Types generated successfully
```

---

## 4. Remaining Hosted Execution & JWT Acceptance Risks

1. **Hosted DDL execution unverified:** M001 has not been executed against `myejcmouwulpsmwvbbcz`. Live PostgreSQL role creation (`fuelshift_rpc_owner`), automatic `supabase_admin` membership grant (`ADMIN=true, SET=false, INHERIT=false`), temporary `SET ROLE`/grant cleanup, function ownership transfers, and opening/closing `DO $$` assertions remain unexecuted remotely.
2. **PL/pgSQL procedural runtime unverified:** Local `pgsql-parser` validates SQL grammar and top-level DDL/SQL statements, not live PL/pgSQL execution inside `DO $$ ... $$`, `private.guard_profile_mutation()`, or `public.get_my_profile()`.
3. **Real-user JWT acceptance unverified:** Hosted testing with real PostgREST `request.jwt.claim.sub` / `request.jwt.claims` settings is still required to confirm:
   - Active `ATTENDANT` and `MANAGER` JWTs resolve correctly in `private.active_role()`, `profiles_authenticated_read`, and `public.get_my_profile()`.
   - Missing/empty claims return `NULL` / `UNAUTHENTICATED`, and inactive or missing profiles return `FORBIDDEN` / 0 rows.
   - Malformed JSON in `request.jwt.claims` (when `request.jwt.claim.sub` is empty) or malformed UUID in `sub` fails closed by raising an error rather than granting access.
   - Direct mutations remain denied and `guard_profile_mutation` blocks `DELETE` and immutable column updates (`id`, `role`, `created_at`).
4. **Installer invocation hygiene:** Future approved deployment must run M001 in a single transaction as `postgres` without unintended Vault secret updates, seeds, or custom-role side effects.
