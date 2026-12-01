# M001 independent review — FuelShift, 1 December 2026

## Project decision and Auth findings

Use the single Supabase project `myejcmouwulpsmwvbbcz` for development,
testing, and deployment. This concentrates migration and test risk in the
eventual production project. There is no separate staging rehearsal or restore
target. Installation must be reviewed as one atomic change, with a fresh
reference check and a verified backup/recovery plan. Use synthetic identities
only once account creation is separately authorized.

Prior read-only SQL inspection found zero Auth users/identities and no profile
table. The dashboard Auth settings page required browser sign-in. The authenticated
CLI `config diff` and `config pull --dry-run` both failed because no local
`supabase/config.toml` exists. No setting was changed. Email/password provider,
public signup, email confirmation, SMTP, redirect URLs, token expiry, and MFA
settings are **unverified**. They must be reviewed in an authenticated dashboard
session before public login or account provisioning.

## SQL artifact and assumptions

Review `supabase/migrations/20261201000100_m001_foundation.sql` in full.
It has not been executed. It is intentionally non-idempotent and aborts if the
creator is not `postgres` or if target objects exist. It creates only the
dedicated role, `public.role` enum, `public.profiles`, `private` schema,
two private helpers, profile RLS policies, and `get_my_profile()`.
The profile guard is a private trigger function that protects immutable fields.
No business table or business RPC is present.

The SQL assumes the installer is `postgres`, the same role whose default ACLs
were observed in the read-only preflight. If installation uses another role,
stop and revise the default privilege statements for that actual creator.
The schema/table owner remains `postgres`; all M001 functions become owned by
`fuelshift_rpc_owner`. The platform `public` schema itself remains owned by
`pg_database_owner`; the `private` schema is owned by `postgres`.

## Privilege matrix

| Principal | Ownership and membership | Persistent privileges | Explicit denial / cleanup |
| --- | --- | --- | --- |
| `postgres` migration creator | Owns `private` schema and `profiles`; creates enum/functions before transfer | Administrative table access for controlled provisioning; `auth.uid()` execute | Must be exact executing role; temporary membership in `fuelshift_rpc_owner` removed before COMMIT |
| `pg_database_owner` | Owns existing `public` schema | Existing platform schema ownership | Does not own FuelShift functions or profiles |
| `fuelshift_rpc_owner` | NOLOGIN, NOINHERIT, NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION; owns all M001 functions | `SELECT` on profiles, `USAGE` on public/private/auth and role type, `EXECUTE auth.uid()`; owner-only profile SELECT RLS | No table/schema ownership, table writes, schema CREATE, app membership, or service-role privileges |
| `authenticated` | No membership in function owner | `SELECT` on profiles under active self/manager RLS; private schema USAGE plus exact `active_role()` EXECUTE for policy; exact `get_my_profile()` EXECUTE | No profile INSERT/UPDATE/DELETE/TRUNCATE; no guard EXECUTE; no arbitrary private table access |
| `anon` | No membership in function owner | Existing platform schema access only | No profiles privileges or FuelShift function EXECUTE |
| `authenticator` | Existing platform memberships in anon/authenticated/service_role with SET | Existing gateway behavior | Must never gain membership in function owner |
| `service_role` | Existing platform BYPASSRLS role | Platform administration only; never application runtime | Explicitly revoked from new profile/function grants; no function-owner membership |

Installation sequence grants `fuelshift_rpc_owner` to `postgres` with `INHERIT
FALSE, SET TRUE` and grants that owner temporary CREATE on `public` and
`private`. Functions are transferred, then CREATE and membership are revoked
before COMMIT. Exact grant syntax, permission to transfer ownership, and
membership cleanup are **unverified** until the approved transaction runs.

The subsequent unfiltered `pg_default_acl` inspection for `postgres` reported
**no global ACL rows**. It reported schema-specific defaults in `public` and
`storage`. The recorded `public` table ACL was
`{postgres=arwdDxtm,anon=Dxtm,authenticated=Dxtm,service_role=Dxtm}`;
the sequence ACL was `{postgres=rwU}` and the function ACL was
`{postgres=X}`. Thus the application-role table privileges are specifically
from `public`, and the existing `IN SCHEMA public ... REVOKE ALL ON TABLES`
removes them for objects subsequently created by `postgres`. The corresponding
public sequence/function revocations remove any schema-specific app grants;
none were observed for those two object classes. No global table or sequence
revoke is needed. PostgreSQL's built-in global default grants function
`EXECUTE` to PUBLIC even when `pg_default_acl` has no global row, so the
unqualified function EXECUTE revoke remains necessary. Per-schema revocation
cannot remove that built-in global grant. The new `private` schema revocations
keep future private objects restricted. Existing `storage` defaults belong to
the platform and are untouched. The migration does not change
`supabase_admin` defaults, because that role is not the asserted creator.
Each new M001 object also receives explicit revocations and narrow grants.
See [PostgreSQL 17 default privilege semantics](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).

## SQL static checks

Review before any installation:

```powershell
rg -n 'CREATE (ROLE|TYPE|SCHEMA|TABLE|FUNCTION|POLICY|TRIGGER)|ALTER (TABLE|FUNCTION|DEFAULT PRIVILEGES)|GRANT|REVOKE|SECURITY DEFINER|SET search_path' supabase/migrations/20261201000100_m001_foundation.sql
rg -n -i 'nozzles|settings|shifts|readings|collections|audit|ledger|service.role.key|drop |truncate ' supabase/migrations/20261201000100_m001_foundation.sql
```

Second search should show no business DDL, credential, DROP, or TRUNCATE.
Code review must confirm exact owner flags, fixed empty search paths, fully
qualified relation/function names, no user metadata authorization, no app
writes, fail-closed profile checks, and nonrecursive owner policy. Static text
checks cannot prove hosted execution or effective grants.

## Expected catalog verification after separately approved installation

Run these as read-only queries against the exact ref after installation.
They are **not** run now. Compare actual outputs against the expectations.

```sql
SELECT rolname, rolcanlogin, rolinherit, rolbypassrls, rolsuper,
       rolcreatedb, rolcreaterole, rolreplication
FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner';
-- Exactly one row; every flag false.

SELECT member.rolname AS member, parent.rolname AS granted_role
FROM pg_catalog.pg_auth_members m
JOIN pg_catalog.pg_roles member ON member.oid=m.member
JOIN pg_catalog.pg_roles parent ON parent.oid=m.roleid
WHERE parent.rolname='fuelshift_rpc_owner';
-- Zero rows, including no postgres/authenticator/app membership.

SELECT n.nspname, c.relname, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity, c.relforcerowsecurity, c.relacl
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname='profiles';
-- Owner postgres; RLS and FORCE RLS true; authenticated/fuelshift owner SELECT only.

SELECT n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid),
       pg_catalog.pg_get_userbyid(p.proowner) AS owner, p.prosecdef,
       p.proconfig, p.proacl
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE (n.nspname='public' AND p.proname='get_my_profile')
   OR (n.nspname='private' AND p.proname IN ('active_role','guard_profile_mutation'));
-- Three exact zero-argument signatures, dedicated owner; two SECURITY DEFINER,
-- guard SECURITY INVOKER; search_path empty; exact ACLs.

SELECT schemaname, tablename, policyname, roles, cmd, qual
FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='profiles';
-- Owner SELECT true and authenticated active self/manager SELECT only.

SELECT grantee, privilege_type FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name='profiles';
-- No application write privilege. Check column grants separately too.

SELECT has_function_privilege('authenticated','public.get_my_profile()','EXECUTE') AS auth_exec,
       has_function_privilege('anon','public.get_my_profile()','EXECUTE') AS anon_exec,
       has_function_privilege('service_role','public.get_my_profile()','EXECUTE') AS service_exec,
       has_function_privilege('authenticated','private.active_role()','EXECUTE') AS helper_exec,
       has_function_privilege('authenticated','private.guard_profile_mutation()','EXECUTE') AS guard_exec;
-- true, false, false, true, false.

SELECT has_schema_privilege('fuelshift_rpc_owner','public','CREATE') AS public_create,
       has_schema_privilege('fuelshift_rpc_owner','private','CREATE') AS private_create,
       has_table_privilege('fuelshift_rpc_owner','public.profiles','SELECT') AS owner_read,
       has_table_privilege('fuelshift_rpc_owner','public.profiles','UPDATE') AS owner_update;
-- false, false, true, false.

SELECT d.defaclrole::regrole AS creator, d.defaclnamespace AS namespace_oid,
       CASE WHEN d.defaclnamespace=0 THEN '(global)'
            ELSE d.defaclnamespace::regnamespace::text END AS scope,
       d.defaclobjtype AS object_type, d.defaclacl
FROM pg_catalog.pg_default_acl d
WHERE d.defaclrole='postgres'::regrole
ORDER BY scope, object_type;
-- Distinguish global from public/private/storage; r=table, S=sequence,
-- f=function. After M001, global f must exclude PUBLIC EXECUTE; global r/S
-- still have no explicit entries. Public r/S/f must have no app-role grants.
-- Private r/S/f must have no app-role grants. Storage rows must match the
-- pre-install snapshot, unchanged. Owner privileges intentionally remain.
```

After separately authorized synthetic account provisioning, test the direct
RPC under **real verified JWTs**, not only SQL role simulation:

| Case | Expected result |
| --- | --- |
| Anonymous call | EXECUTE denied at gateway or sanitized unauthenticated response |
| Auth user without profile | `{ok:false,code:"FORBIDDEN",message:"Access denied"}` |
| Inactive profile | Same `FORBIDDEN`; zero table visibility |
| Active attendant | Own profile success; attendant sees only own profile via direct SELECT |
| Active manager | Own profile success; direct SELECT can include staff profiles, including inactive |
| Attendant/manager direct UPDATE of own role or active flag | Permission denied; row unchanged |
| User metadata claiming manager | No authorization change |

Verify database state before and after denied writes with a trusted read-only
observer. Real JWT tests and profile provisioning are **not run** in this task.

## Unverified installation operations and recovery

Read-only inspection cannot establish: role creation with exact attributes;
temporary membership grant and SET semantics; private schema creation; enum
creation; `auth.users` FK and profile table creation; default ACL alteration;
ownership transfer of all three functions; final membership/CREATE revocation;
RLS/force-policy behavior under actual JWTs; Auth signup restrictions; and
whether a hosted migration tool executes this entire file atomically as
`postgres`. Do not treat catalog capabilities as proof of successful setup.

Before installation, capture an independent backup/restore strategy and
current catalog/migration evidence. Because this is the sole project, a failed
transaction should be diagnosed and retried only after confirming that no
objects or privileges persisted. If a tool applies only part of the file,
freeze provisioning and traffic, compare each object and ACL to this review,
and repair through a separately reviewed forward migration. Do not issue a
destructive rollback against profiles or Auth identities. If privileged
functions are exposed unexpectedly, first restrict their EXECUTE grants in
an approved incident change, then inspect access and audit evidence. No
rollback command is supplied here.

M1 PARTIALLY COMPLETE
