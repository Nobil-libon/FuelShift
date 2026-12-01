# M001 hosted execution feasibility — 1 December 2026

**Project:** FuelShift, `myejcmouwulpsmwvbbcz`. **Verdict: BLOCKED for the exact
reviewed M001.** This is a documentation and local CLI investigation. No
remote SQL, migration, role, or database operation was executed in this task.

## Intended mechanism and local evidence

The versioned file is `supabase/migrations/20261201000100_m001_foundation.sql`.
Supabase documents `supabase db push --remote` as the hosted deployment path:
it compares local files with `supabase_migrations.schema_migrations` and applies
pending files in order. Local CLI 3.4.0 help accepts
`--remote=myejcmouwulpsmwvbbcz` and `--dry-run`. It also says `db push`
updates configured Vault secrets before migrations unless `--skip-vault` is
used. Any future approved installation must review that side effect and use
an explicitly scoped invocation. `supabase migration up --remote=...` is a
second CLI application path; `supabase db query --remote=...` can execute SQL
but is not the intended versioned migration workflow. These commands were
examined with `--help` only. The local linked ref file contains the exact
target. No dry run or application command ran here.

[Supabase deployment guide](https://supabase.com/docs/guides/deployment/database-migrations)
and [CLI workflow](https://supabase.com/docs/guides/local-development/cli-workflows)
describe the hosted migration path.

## Effective execution identity

The migration asserts `current_user = 'postgres'`. Prior read-only SQL through
`supabase db query --read-only` returned `supabase_read_only_user`; that is
**not** evidence for the write migration path. Supabase describes `postgres`
as its default admin database role and says a passwordless CLI connection
creates a temporary `cli_login_postgres` role that is a member of `postgres`.
An official CLI issue describes stepping down via `SET ROLE postgres` on the
passwordless path, but that issue concerns earlier CLI versions and is not a
project-specific execution trace. With a database password, the connection
may instead be directly as `postgres`. Neither path was invoked here.
The effective `current_user` for CLI 3.4.0 on this project is therefore
**unverified**. CLI authentication and link status alone do not prove it.

Sources: [Supabase roles](https://supabase.com/docs/guides/database/postgres/roles),
[Supabase membership note](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922),
[CLI issue on temporary login role](https://github.com/supabase/cli/issues/6236).

## Operation feasibility

| M001 operation | Documentary/catalog evidence | Outcome for exact script |
| --- | --- | --- |
| `CREATE ROLE` with NOLOGIN, NOINHERIT, NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION | Prior catalog inspection showed hosted `postgres` has CREATEROLE and is not superuser. PostgreSQL 17 supports these attributes; Supabase permits custom roles. | Plausible under `postgres`, not executed. |
| Temporary membership with `SET TRUE, INHERIT FALSE` | PostgreSQL 17 supports membership options. Supabase's own guidance shows a temporary SET grant for ownership changes. | Plausible, not executed. |
| Temporary schema CREATE and `ALTER FUNCTION ... OWNER TO` | PostgreSQL requires installer ability to SET ROLE to new owner and new owner CREATE on the function schema. M001 grants these temporarily. | Plausible, but public/private grant authority and hosted execution still untested. |
| Remove all memberships in `fuelshift_rpc_owner` | PostgreSQL 17 automatically gives a non-superuser CREATEROLE creator an ADMIN membership in each role it creates. On Supabase, `supabase_admin` is recorded as grantor; the creating `postgres` role cannot revoke that membership. | **Blocked.** M001's `REVOKE fuelshift_rpc_owner FROM postgres` can remove only the temporary self-granted membership. Its final zero-membership assertion will still see the automatic ADMIN membership and abort. |
| Exact function ownership and ACL state | Read-only catalog inspections establish prerequisites, not actual resulting ACLs. | Unverified. |

The retained automatic membership has `SET FALSE` and `INHERIT FALSE`, so it
does not automatically give `postgres` the function owner's privileges. It
does provide `ADMIN OPTION`, and M001 explicitly requires **zero** memberships.
Relaxing that assertion would change the reviewed security model and is not
done here. [PostgreSQL 17 role attributes](https://www.postgresql.org/docs/17/role-attributes.html)
and [Supabase's membership guidance](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922)
directly describe this restriction. The precise SQLSTATE, whether the earlier
REVOKE emits a notice or error, and any other hosted checks remain untested.

## Atomicity

Supabase's current CLI workflow says ordinary migration files run inside a
wrapper transaction unless marked `-- pg-delta: transaction=false` or split
for incompatible statements. M001 contains no such directive and no known
nontransactional statement. PostgreSQL supports its listed DDL in a
transaction in principle. However, **M001 itself begins with `BEGIN;` and
ends with `COMMIT;`**. Supabase's runner also records migration history.
An embedded COMMIT can end the migration transaction before its history row
is inserted, so an interrupted or failed history write may leave schema and
history inconsistent. The CLI's exact handling of this file was not tested.
Atomicity of the complete M001 plus history is **not established**. This is
an independent pre-installation blocker even if role membership is resolved.
Supabase documents the wrapper behavior in its
[CLI workflow](https://supabase.com/docs/guides/local-development/cli-workflows);
its [public troubleshooting discussion](https://github.com/orgs/supabase/discussions/52761)
warns about embedded transaction commands. The latter is guidance, not a
reproduction on CLI 3.4.0 and this project.

## Platform restrictions and unresolved questions

Supabase does not grant `postgres` superuser access. Its published unsupported
operations include `ALTER USER ... WITH SUPERUSER`, which M001 does not use.
No documented ban on creating a NOLOGIN/NOBYPASSRLS role or transferring a
function to it was found. The **specific documented restriction** is the
unrevokable automatic admin membership described above.
[Supabase unsupported operations](https://supabase.com/docs/guides/database/postgres/roles-superuser).

Before any installation approval, independently resolve:

1. Which CLI 3.4.0 connection mode will be used and what `current_user` its
   migration statements actually see. The file's assertion will abort if it
   is not `postgres`.
2. Whether architecture approval can accommodate Supabase's automatic
   `postgres` ADMIN membership with `SET FALSE`/`INHERIT FALSE`, or whether
   an authorized platform administrator can provision and isolate the role
   under the required model. Do not silently remove the assertion.
3. How to preserve migration and history atomicity without embedded
   `BEGIN`/`COMMIT`, and whether CLI 3.4.0 handles the chosen file as one
   transactional unit.
4. Whether the installer can grant temporary CREATE on both schemas and
   transfer all three functions, then remove the temporary self-granted SET
   membership and CREATE privileges.
5. Whether hosted migration tooling requires a local config file and whether
   any pre-migration Vault action would occur; `--skip-vault` exists in help.

These are gates for a later reviewed revision and controlled installation.
No change to the dedicated owner security model or M001 was made here.

**Final verdict: BLOCKED** for the exact M001 on the intended hosted path.

M001 NOT EXECUTED
