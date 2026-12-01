# M001 default privilege reconciliation — 1 December 2026

**Target:** FuelShift `myejcmouwulpsmwvbbcz`. **Mode:** local review only.
M001 has not been executed or changed in this reconciliation.

## Observed ACL evidence

The user reports that an unfiltered `pg_default_acl` inspection for creator
`postgres` found **no rows with `defaclnamespace = 0`**. It found schema-specific
rows for `public` and `storage`, covering tables (`r`), sequences (`S`), and
functions (`f`). The earlier recorded `public` rows were:

| Scope / object | Recorded `defaclacl` | Interpretation |
| --- | --- | --- |
| `public` / table | `{postgres=arwdDxtm/postgres,anon=Dxtm/postgres,authenticated=Dxtm/postgres,service_role=Dxtm/postgres}` | Broad app-role table grants are schema-specific. |
| `public` / sequence | `{postgres=rwU/postgres}` | No recorded app-role sequence grant. |
| `public` / function | `{postgres=X/postgres}` | No recorded app-role function grant in this schema row. |
| global / all three classes | No explicit rows reported | Built-in PostgreSQL defaults still apply. |
| `storage` / all three classes | Rows reported, exact ACL strings not reproduced in the supplied summary | Existing platform defaults; M001 leaves them untouched. |

The exact `storage` ACL strings and the full unfiltered query output were not
provided in this chat. Their lack does not change the `public` correction, but
a pre/post installation snapshot is needed to prove `storage` stayed unchanged.

## Concern and resolution

The prior concern was correct in principle: schema-specific REVOKE cannot
cancel a global GRANT. The new evidence shows there are **no explicit global
table or sequence default ACLs** for `postgres`. PostgreSQL's built-in defaults
give the creator its ordinary table/sequence privileges, not application-role
grants. Global table/sequence revocations would therefore add no necessary
protection and would alter a wider default scope than M001 needs.

The observed application-role table privileges arise in `public`. The existing
statement `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE
ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role` removes those
schema-specific additions for future `postgres`-created public tables. The
analogous public sequence and function statements are narrowly scoped and
remain as defensive restrictions; no app-role grant was observed in their
recorded `public` ACLs. The private statements restrict the newly created
private schema. None names `storage`.

PostgreSQL grants function EXECUTE to PUBLIC by built-in global default even
when no global `pg_default_acl` row exists. The existing unqualified
`ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM
PUBLIC` is therefore required; a schema-specific revoke cannot replace it.
Explicit M001 grants to `authenticated` for `get_my_profile()` and
`private.active_role()` remain intact.

No SQL change was made. The updated review note replaces the previous
unresolved global-default concern with this evidence-based interpretation.
See [PostgreSQL 17 ALTER DEFAULT PRIVILEGES](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).

## Static review

Review the unchanged migration for its exact seven default-privilege
statements: one global function EXECUTE revoke; three public table/sequence/
function revokes; three private table/sequence/function revokes. There is no
global table/sequence revoke and no `IN SCHEMA storage` statement. The script
still asserts `current_user = 'postgres'`, and its explicit profile/function
grants remain after the default ACL section. Static checks were run locally.
A PowerShell text check found seven default privilege statements, the global
function revoke, the public table revoke, and the explicit profile SELECT
grant. It found no global table/sequence revoke and no storage default change.
`rg` confirmed the seven statements and two authenticated function EXECUTE
grants at migration lines 25-31, 68, and 118. `git status` reported that this
workspace is not a Git repository; no commit or push occurred. These are text
checks, not SQL execution or hosted privilege tests.

## Remaining installation requirements

- The ACL query establishes defaults **for `postgres`**, not the role the
  hosted migration mechanism will actually use. Verify `current_user` through
  the intended approved installation path. The migration assertion aborts if
  it is not `postgres`; revise for the real creator before retrying.
- After a separately approved installation, query `pg_default_acl` with
  `defaclnamespace` shown as global/public/private/storage and inspect
  effective privileges on newly created objects. Expected: no app grants on
  future `postgres`-created public/private tables or sequences; no PUBLIC
  function EXECUTE by default; explicit M001 function grants remain; `storage`
  defaults unchanged. Owner privileges intentionally remain.
- Role creation, ownership transfer, hosted default ACL changes, RLS, and
  real-JWT behavior remain unverified. No remote SQL or migration ran here.

**Recommendation: READY FOR INDEPENDENT REVIEW** of this default ACL scope.
This is not approval to execute M001.

M001 NOT EXECUTED
