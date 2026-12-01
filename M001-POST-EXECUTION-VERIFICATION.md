# M001 Post-Execution Production Verification Report

**Final Verdict: `SUCCESS`** — All database role, membership, object, trigger, RLS, ACL, default-ACL, and migration-history invariants verified on production (`myejcmouwulpsmwvbbcz`) via strictly read-only queries. **Real-user JWT/RLS acceptance remains `UNVERIFIED` until tested through authenticated application sessions.**

- **Verification date (local):** 2026-12-01 (Asia/Calcutta)
- **Catalog snapshot timestamp (UTC):** `2026-12-01T15:16:46.229519+00:00`
- **Migration history timestamp (UTC):** `2026-12-01 15:17:01.119955+00`
- **Target project:** `FuelShift` (`myejcmouwulpsmwvbbcz`, production)
- **Applied migration file:** `supabase/migrations/20261201000100_m001_foundation.sql`
- **Local migration SHA256 (confirmed unchanged):** `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`
- **PostgreSQL version:** `17.12` (`server_version_num = 170012`, `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`)

---

## 1. Summary of Invariants (PASS / FAIL / UNVERIFIED)

| Category | Invariant | Status | Verified Detail |
| --- | --- | --- | --- |
| Target & History | Project ref & status | **PASS** | `FuelShift (myejcmouwulpsmwvbbcz) · production`, `current_database = postgres`, `in_recovery = false`, PG `17.12`. |
| Target & History | `supabase_migrations.schema_migrations` exists | **PASS** | Schema exists (`true`), table regclass `supabase_migrations.schema_migrations`. |
| Target & History | Version `20261201000100` recorded once, no extras | **PASS** | Exactly 1 row: `version = "20261201000100"`, `name = "m001_foundation"`, `statement_count = 39`. |
| Owner Role | `fuelshift_rpc_owner` exists & 7 restrictive flags | **PASS** | `rolcanlogin`, `rolinherit`, `rolbypassrls`, `rolsuper`, `rolcreatedb`, `rolcreaterole`, `rolreplication` all `false`. |
| Owner Role | Exact Option A incoming membership & 0 outgoing | **PASS** | 1 row total: `member = postgres`, `granted_role = fuelshift_rpc_owner`, `grantor = supabase_admin`, `admin_option = true`, `set_option = false`, `inherit_option = false`. |
| Objects | `public.role` enum labels | **PASS** | `["ATTENDANT", "MANAGER"]`, owner `postgres`. |
| Objects | `public.profiles` columns & constraints | **PASS** | `id` (uuid PK, FK `auth.users(id) ON DELETE RESTRICT`), `full_name` (text CHECK trimmed 1..100), `role` (`public.role`), `is_active` (boolean default `true`), `created_at` (timestamptz default `now()`), owner `postgres`. |
| Objects | `private` schema | **PASS** | Exists, owner `postgres`. |
| Objects | All 3 functions exist & owned by `fuelshift_rpc_owner` | **PASS** | `private.active_role()`, `private.guard_profile_mutation()`, `public.get_my_profile()` all owned by `fuelshift_rpc_owner`. |
| Objects | `guard_profile_mutation` trigger enabled | **PASS** | `enabled = "O"` (enabled), `BEFORE DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.guard_profile_mutation()`. |
| Security | `ENABLE` and `FORCE ROW LEVEL SECURITY` | **PASS** | `relrowsecurity = true`, `relforcerowsecurity = true`. |
| Security | Expected policies & expressions | **PASS** | `profiles_owner_read` (`fuelshift_rpc_owner`, `SELECT`, `true`) and `profiles_authenticated_read` (`authenticated`, `SELECT`, `active_role() IS NOT NULL AND (id = <JWT sub expr> OR active_role() = 'MANAGER'::role)`). |
| Security | Direct writes denied for `PUBLIC`/`anon`/`authenticated`/`service_role` | **PASS** | `PUBLIC`/`anon`/`service_role` have no privileges; `authenticated` & `fuelshift_rpc_owner` have `SELECT` only (`INSERT`/`UPDATE`/`DELETE` all `false`). |
| Security | Function `EXECUTE` grants | **PASS** | `active_role()` & `get_my_profile()` granted to `authenticated` only; `guard_profile_mutation()` revoked from `PUBLIC`/`anon`/`authenticated`/`service_role`. |
| Security | `private` schema & owner `CREATE` privileges | **PASS** | `private` USAGE for `authenticated` & `fuelshift_rpc_owner` only (`public=false`, `anon=false`); owner `CREATE` on `public` and `private` both `false`. |
| Security | `SECURITY DEFINER` empty fixed `search_path` | **PASS** | `private.active_role()` & `public.get_my_profile()` (`security_definer = true`) and `private.guard_profile_mutation()` (`security_definer = false`) all have `proconfig = ["search_path=\"\""]`. |
| Security | No runtime `auth.uid()` or unintended Auth grants | **PASS** | `0` runtime `auth.uid()` calls in function/policy definitions; `owner_auth_usage = false`. |
| Security | `postgres` default ACLs & unchanged `storage` ACLs | **PASS** | Global `f: {postgres=X/postgres}`; `public` `S`/`f`/`r` restricted to `postgres`; `storage` default and table ACLs unchanged. |
| JWT Acceptance | Real-user JWT / RLS acceptance | **UNVERIFIED** | Not tested with authenticated sessions (no write tests permitted). |

---

## 2. Read-Only Queries Executed

All remote checks ran strictly read-only (`supabase.cmd db query --remote=myejcmouwulpsmwvbbcz --read-only ... -o json`), exiting `0` under `supabase_read_only_user`.

### Query 1: Full Catalog & Security Inventory

```sql
SELECT pg_catalog.jsonb_build_object(
  'observed_at_utc', pg_catalog.clock_timestamp(),
  'identity', pg_catalog.jsonb_build_object(
    'current_database', pg_catalog.current_database(),
    'current_user', current_user,
    'session_user', session_user,
    'server_version', pg_catalog.current_setting('server_version'),
    'server_version_num', pg_catalog.current_setting('server_version_num'),
    'version', pg_catalog.version(),
    'in_recovery', pg_catalog.pg_is_in_recovery()
  ),
  'migration_ledger', pg_catalog.jsonb_build_object(
    'schema_exists', EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'supabase_migrations'),
    'table_regclass', pg_catalog.to_regclass('supabase_migrations.schema_migrations')::text
  ),
  'owner_role', (
    SELECT pg_catalog.jsonb_build_object(
      'exists', true,
      'rolname', r.rolname,
      'rolcanlogin', r.rolcanlogin,
      'rolinherit', r.rolinherit,
      'rolbypassrls', r.rolbypassrls,
      'rolsuper', r.rolsuper,
      'rolcreatedb', r.rolcreatedb,
      'rolcreaterole', r.rolcreaterole,
      'rolreplication', r.rolreplication
    )
    FROM pg_catalog.pg_roles r WHERE r.rolname = 'fuelshift_rpc_owner'
  ),
  'owner_memberships', (
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'member', mr.rolname,
      'granted_role', rr.rolname,
      'grantor', gr.rolname,
      'admin_option', m.admin_option,
      'inherit_option', m.inherit_option,
      'set_option', m.set_option
    ) ORDER BY mr.rolname, rr.rolname, gr.rolname), '[]'::jsonb)
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles mr ON mr.oid = m.member
    JOIN pg_catalog.pg_roles rr ON rr.oid = m.roleid
    JOIN pg_catalog.pg_roles gr ON gr.oid = m.grantor
    WHERE mr.rolname = 'fuelshift_rpc_owner' OR rr.rolname = 'fuelshift_rpc_owner'
  ),
  'enum_public_role', (
    SELECT pg_catalog.jsonb_build_object(
      'owner', pg_catalog.pg_get_userbyid(t.typowner),
      'acl', t.typacl::text,
      'labels', (SELECT pg_catalog.jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_catalog.pg_enum e WHERE e.enumtypid = t.oid)
    )
    FROM pg_catalog.pg_type t
    JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'role'
  ),
  'profiles_table', (
    SELECT pg_catalog.jsonb_build_object(
      'owner', pg_catalog.pg_get_userbyid(c.relowner),
      'relrowsecurity', c.relrowsecurity,
      'relforcerowsecurity', c.relforcerowsecurity,
      'acl', c.relacl::text,
      'columns', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'name', a.attname,
          'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
          'notnull', a.attnotnull,
          'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid)
        ) ORDER BY a.attnum)
        FROM pg_catalog.pg_attribute a
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      ),
      'constraints', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'name', con.conname,
          'type', con.contype,
          'confdeltype', con.confdeltype,
          'def', pg_catalog.pg_get_constraintdef(con.oid)
        ) ORDER BY con.conname)
        FROM pg_catalog.pg_constraint con
        WHERE con.conrelid = c.oid
      ),
      'policies', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'name', pol.polname,
          'cmd', pol.polcmd,
          'permissive', pol.polpermissive,
          'roles', (SELECT pg_catalog.array_agg(pg_catalog.pg_get_userbyid(r)) FROM pg_catalog.unnest(pol.polroles) AS r),
          'qual', pg_catalog.pg_get_expr(pol.polqual, pol.polrelid),
          'with_check', pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid)
        ) ORDER BY pol.polname)
        FROM pg_catalog.pg_policy pol
        WHERE pol.polrelid = c.oid
      ),
      'triggers', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'name', tg.tgname,
          'enabled', tg.tgenabled,
          'function', tg.tgfoid::pg_catalog.regprocedure::text,
          'def', pg_catalog.pg_get_triggerdef(tg.oid)
        ) ORDER BY tg.tgname)
        FROM pg_catalog.pg_trigger tg
        WHERE tg.tgrelid = c.oid AND NOT tg.tgisinternal
      )
    )
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'profiles'
  ),
  'schemas', (
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'schema', n.nspname,
      'owner', pg_catalog.pg_get_userbyid(n.nspowner),
      'acl', n.nspacl::text
    ) ORDER BY n.nspname)
    FROM pg_catalog.pg_namespace n
    WHERE n.nspname IN ('public', 'private', 'auth', 'storage')
  ),
  'functions', (
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'signature', p.oid::pg_catalog.regprocedure::text,
      'owner', pg_catalog.pg_get_userbyid(p.proowner),
      'security_definer', p.prosecdef,
      'volatility', p.provolatile,
      'proconfig', p.proconfig,
      'acl', p.proacl::text,
      'definition', pg_catalog.pg_get_functiondef(p.oid)
    ) ORDER BY p.oid::pg_catalog.regprocedure::text)
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'private' AND p.proname IN ('active_role', 'guard_profile_mutation'))
       OR (n.nspname = 'public' AND p.proname = 'get_my_profile')
  ),
  'effective_privileges', pg_catalog.jsonb_build_object(
    'owner_public_create', pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'public', 'CREATE'),
    'owner_private_create', pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'private', 'CREATE'),
    'owner_private_usage', pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'private', 'USAGE'),
    'owner_auth_usage', pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'auth', 'USAGE'),
    'owner_auth_uid_exec', pg_catalog.has_function_privilege('fuelshift_rpc_owner', 'auth.uid()', 'EXECUTE'),
    'owner_profiles_select', pg_catalog.has_table_privilege('fuelshift_rpc_owner', 'public.profiles', 'SELECT'),
    'owner_profiles_insert', pg_catalog.has_table_privilege('fuelshift_rpc_owner', 'public.profiles', 'INSERT'),
    'owner_profiles_update', pg_catalog.has_table_privilege('fuelshift_rpc_owner', 'public.profiles', 'UPDATE'),
    'owner_profiles_delete', pg_catalog.has_table_privilege('fuelshift_rpc_owner', 'public.profiles', 'DELETE'),
    'authenticated_private_usage', pg_catalog.has_schema_privilege('authenticated', 'private', 'USAGE'),
    'authenticated_private_create', pg_catalog.has_schema_privilege('authenticated', 'private', 'CREATE'),
    'authenticated_profiles_select', pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'SELECT'),
    'authenticated_profiles_insert', pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'INSERT'),
    'authenticated_profiles_update', pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'UPDATE'),
    'authenticated_profiles_delete', pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'DELETE'),
    'anon_private_usage', pg_catalog.has_schema_privilege('anon', 'private', 'USAGE'),
    'anon_profiles_select', pg_catalog.has_table_privilege('anon', 'public.profiles', 'SELECT'),
    'anon_profiles_insert', pg_catalog.has_table_privilege('anon', 'public.profiles', 'INSERT'),
    'anon_profiles_update', pg_catalog.has_table_privilege('anon', 'public.profiles', 'UPDATE'),
    'anon_profiles_delete', pg_catalog.has_table_privilege('anon', 'public.profiles', 'DELETE'),
    'service_role_profiles_select', pg_catalog.has_table_privilege('service_role', 'public.profiles', 'SELECT'),
    'service_role_profiles_insert', pg_catalog.has_table_privilege('service_role', 'public.profiles', 'INSERT'),
    'service_role_profiles_update', pg_catalog.has_table_privilege('service_role', 'public.profiles', 'UPDATE'),
    'service_role_profiles_delete', pg_catalog.has_table_privilege('service_role', 'public.profiles', 'DELETE'),
    'public_profiles_select', pg_catalog.has_table_privilege('public', 'public.profiles', 'SELECT'),
    'public_profiles_insert', pg_catalog.has_table_privilege('public', 'public.profiles', 'INSERT'),
    'public_profiles_update', pg_catalog.has_table_privilege('public', 'public.profiles', 'UPDATE'),
    'public_profiles_delete', pg_catalog.has_table_privilege('public', 'public.profiles', 'DELETE'),
    'public_private_usage', pg_catalog.has_schema_privilege('public', 'private', 'USAGE'),
    'role_type_usage', pg_catalog.jsonb_build_object(
      'public', pg_catalog.has_type_privilege('public', 'public.role', 'USAGE'),
      'anon', pg_catalog.has_type_privilege('anon', 'public.role', 'USAGE'),
      'authenticated', pg_catalog.has_type_privilege('authenticated', 'public.role', 'USAGE'),
      'service_role', pg_catalog.has_type_privilege('service_role', 'public.role', 'USAGE'),
      'fuelshift_rpc_owner', pg_catalog.has_type_privilege('fuelshift_rpc_owner', 'public.role', 'USAGE')
    ),
    'fn_active_role_exec', pg_catalog.jsonb_build_object(
      'public', pg_catalog.has_function_privilege('public', 'private.active_role()', 'EXECUTE'),
      'anon', pg_catalog.has_function_privilege('anon', 'private.active_role()', 'EXECUTE'),
      'authenticated', pg_catalog.has_function_privilege('authenticated', 'private.active_role()', 'EXECUTE'),
      'service_role', pg_catalog.has_function_privilege('service_role', 'private.active_role()', 'EXECUTE')
    ),
    'fn_guard_exec', pg_catalog.jsonb_build_object(
      'public', pg_catalog.has_function_privilege('public', 'private.guard_profile_mutation()', 'EXECUTE'),
      'anon', pg_catalog.has_function_privilege('anon', 'private.guard_profile_mutation()', 'EXECUTE'),
      'authenticated', pg_catalog.has_function_privilege('authenticated', 'private.guard_profile_mutation()', 'EXECUTE'),
      'service_role', pg_catalog.has_function_privilege('service_role', 'private.guard_profile_mutation()', 'EXECUTE')
    ),
    'fn_get_my_profile_exec', pg_catalog.jsonb_build_object(
      'public', pg_catalog.has_function_privilege('public', 'public.get_my_profile()', 'EXECUTE'),
      'anon', pg_catalog.has_function_privilege('anon', 'public.get_my_profile()', 'EXECUTE'),
      'authenticated', pg_catalog.has_function_privilege('authenticated', 'public.get_my_profile()', 'EXECUTE'),
      'service_role', pg_catalog.has_function_privilege('service_role', 'public.get_my_profile()', 'EXECUTE')
    )
  ),
  'postgres_default_acls', (
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'creator', r.rolname,
      'namespace_oid', d.defaclnamespace,
      'scope', CASE WHEN d.defaclnamespace = 0 THEN '(global)' ELSE n.nspname END,
      'object_type', d.defaclobjtype,
      'acl', d.defaclacl::text
    ) ORDER BY d.defaclnamespace, d.defaclobjtype), '[]'::jsonb)
    FROM pg_catalog.pg_default_acl d
    JOIN pg_catalog.pg_roles r ON r.oid = d.defaclrole
    LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
    WHERE r.rolname = 'postgres'
  ),
  'storage_table_acls', (
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'table', c.relname,
      'acl', c.relacl::text
    ) ORDER BY c.relname), '[]'::jsonb)
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage' AND c.relkind IN ('r', 'p')
  )
) AS post_verify;
```

### Query 2: Migration Ledger Inspection

```sql
SELECT pg_catalog.clock_timestamp() AS observed_at_utc, version, name, pg_catalog.array_length(statements, 1) AS statement_count
FROM supabase_migrations.schema_migrations
ORDER BY version;
```

---

## 3. Actual Remote Outputs

### Query 2 Output (Migration History)

```text
Target: project FuelShift (myejcmouwulpsmwvbbcz) · production
{
  "rows": [
    {
      "name": "m001_foundation",
      "observed_at_utc": "2026-12-01 15:17:01.119955+00",
      "statement_count": 39,
      "version": "20261201000100"
    }
  ]
}
```

### Query 1 Key Observed Catalog State (`2026-12-01T15:16:46.229519+00:00`)

- **Role & memberships:**
  ```json
  "owner_role": {
    "exists": true,
    "rolbypassrls": false,
    "rolcanlogin": false,
    "rolcreatedb": false,
    "rolcreaterole": false,
    "rolinherit": false,
    "rolname": "fuelshift_rpc_owner",
    "rolreplication": false,
    "rolsuper": false
  },
  "owner_memberships": [
    {
      "admin_option": true,
      "granted_role": "fuelshift_rpc_owner",
      "grantor": "supabase_admin",
      "inherit_option": false,
      "member": "postgres",
      "set_option": false
    }
  ]
  ```
- **`public.profiles` ACLs, RLS, policies & trigger:**
  - `acl`: `{postgres=arwdDxtm/postgres,authenticated=r/postgres,fuelshift_rpc_owner=r/postgres}`
  - `relrowsecurity`: `true`, `relforcerowsecurity`: `true`
  - `triggers`: `guard_profile_mutation` (`enabled: "O"`, `BEFORE DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.guard_profile_mutation()`)
- **Functions & `search_path`:**
  - `private.active_role()`: `owner: "fuelshift_rpc_owner"`, `security_definer: true`, `proconfig: ["search_path=\"\""]`, `acl: "{fuelshift_rpc_owner=X/fuelshift_rpc_owner,authenticated=X/fuelshift_rpc_owner}"`
  - `private.guard_profile_mutation()`: `owner: "fuelshift_rpc_owner"`, `security_definer: false`, `proconfig: ["search_path=\"\""]`, `acl: "{fuelshift_rpc_owner=X/fuelshift_rpc_owner}"`
  - `get_my_profile()`: `owner: "fuelshift_rpc_owner"`, `security_definer: true`, `proconfig: ["search_path=\"\""]`, `acl: "{fuelshift_rpc_owner=X/fuelshift_rpc_owner,authenticated=X/fuelshift_rpc_owner}"`
- **Effective privileges:**
  - `owner_public_create: false`, `owner_private_create: false`, `owner_private_usage: true`, `owner_auth_usage: false`. *(Note: `owner_auth_uid_exec: true` reflects PostgreSQL's pre-existing `PUBLIC` `EXECUTE` ACL `{=X/supabase_auth_admin}` on `auth.uid()`, which cannot resolve `auth` without schema `USAGE`, and zero M001 functions or policies call `auth.uid()`.)*
  - `anon_*` and `public_*` privileges on `public.profiles` and `private` schema are all `false`. `service_role_profiles_*` are all `false`. `authenticated` has `SELECT` on `public.profiles`, `USAGE` on `private`, `USAGE` on `public.role`, and `EXECUTE` on `private.active_role()` + `public.get_my_profile()` only.
- **`postgres` default ACLs (`pg_default_acl`):**
  - `(global)` `f`: `{postgres=X/postgres}`
  - `public` `S`: `{postgres=rwU/postgres}`, `f`: `{postgres=X/postgres}`, `r`: `{postgres=arwdDxtm/postgres}`
  - `storage` `S`/`f`/`r`: unchanged (`postgres`, `anon`, `authenticated`, `service_role`).
- **`storage` schema & table ACLs:** Unchanged (`storage` schema ACL `{supabase_admin=UC/supabase_admin,postgres=U*/supabase_admin,anon=U/supabase_admin,authenticated=U/supabase_admin,service_role=U/supabase_admin,supabase_storage_admin=U*C*/supabase_admin,dashboard_user=UC/supabase_admin}`, `objects`/`buckets` ACLs intact).

---

## 4. JWT Acceptance & Next Step

- **Real-user JWT/RLS acceptance:** **`UNVERIFIED`** — no test users, profiles, or writes were created during this read-only verification.
- **Final verdict:** **`SUCCESS`** — all M001 database invariants are verified in production (`myejcmouwulpsmwvbbcz`). Next approved step is read/JWT acceptance verification through real authenticated application sessions (and never modifying M001 retroactively).
