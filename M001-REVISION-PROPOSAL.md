# M001 revision proposal: runner transaction and owner membership

**Target:** FuelShift `myejcmouwulpsmwvbbcz`. **Proposal only.** The original
SQL file was not changed or executed.

## Confirmed basis

Supabase documents `db push --remote` as the versioned hosted migration path.
Its current CLI workflow says ordinary migration files run inside a runner
transaction; the `-- pg-delta: transaction=false` directive opts out. The
reviewed M001 has no opt-out directive but contains its own `BEGIN;` at line 4
and `COMMIT;` at line 134. Embedded transaction control can separate the
schema changes from the runner's migration-history write. The exact behavior
of installed CLI 3.4.0 on this project has not been exercised.
[Supabase CLI workflow](https://supabase.com/docs/guides/local-development/cli-workflows)
and [Supabase migration guide](https://supabase.com/docs/guides/deployment/database-migrations).

## Proposed transaction correction

After owner approval of the final owner-role model, remove the two standalone
transaction-control lines only:

```diff
-BEGIN;
 ... all M001 statements and assertions unchanged ...
-COMMIT;
```

Keep the existing `DO` preflight assertion, all DDL, ACLs, policies, ownership
transfers, and final assertions in one migration file. Do not add
`-- pg-delta: transaction=false`, `CREATE INDEX CONCURRENTLY`, or any other
statement requiring an independent transaction. The expected CLI runner
behavior is to execute the file in its transaction and record the migration
version consistently. This expectation still needs a local or isolated
rehearsal and verification against the exact CLI version; it is not a claim
that the current file is atomic on the hosted project. If the runner splits
the file for a platform-specific reason, stop and redesign the plan before
using the sole hosted project.

## Separate owner-role revision, conditional on explicit decision

The current `REVOKE fuelshift_rpc_owner FROM postgres` is useful to remove
the temporary SET membership that `postgres` grants to itself. It cannot
remove the automatic `supabase_admin`-granted ADMIN membership. The current
final assertion rejects every membership and will abort on the documented
hosted path when `postgres` creates the role. The transaction correction
alone does not make M001 executable.

If the FuelShift owner approves the trusted-administrator exception, propose
replacing the blanket zero-membership test with a strict test that:

- allows exactly one residual `postgres` membership, granted by
  `supabase_admin`, with `ADMIN TRUE`, `SET FALSE`, `INHERIT FALSE`;
- rejects any additional `postgres` membership, especially a self-granted
  `SET TRUE` or `INHERIT TRUE` row;
- rejects every membership of `anon`, `authenticated`, `authenticator`,
  `service_role`, and ordinary users in `fuelshift_rpc_owner`;
- retains the checks that the owner cannot CREATE in `public` or `private`;
- verifies the owner role flags, function owners, profile table ownership,
  ACLs, and RLS after an approved installation.

That proposed exception is **not approved** and no SQL for it is inserted
here. If the owner instead requires literal zero membership, seek an
authorized platform-superuser provisioning route and review its exact
installation sequence; do not let the ordinary CLI silently relax the guard.
See [Supabase membership guidance](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922)
and [M001 architecture decision](M001-ARCHITECTURE-DECISION.md).

## Remaining gates before installation

The effective `current_user` for `supabase db push` with this project's
CLI 3.4.0 authentication path remains unverified. The script asserts
`postgres`; an authenticated CLI alone does not establish that role. The
ability to grant temporary CREATE on both schemas, transfer function
ownership, clean up the temporary SET grant, and satisfy final catalog checks
has not been exercised. The single-project strategy means there is no
separate hosted rehearsal. Confirm backup/recovery and the migration-history
plan before asking for installation approval. Use the exact project reference
for any future controlled action; do not run it during this proposal.

**Decisions requiring explicit owner approval:** whether the residual
`postgres` ADMIN membership is acceptable, or platform-superuser
provisioning is mandatory; and the revised transaction/membership SQL before
any hosted installation.

M001 NOT EXECUTED
