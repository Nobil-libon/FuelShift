# M001 architecture decision: function-owner administration

**Project:** FuelShift `myejcmouwulpsmwvbbcz`  
**State:** decision pending; original M001 unchanged and not executed.

## Confirmed platform behavior

PostgreSQL 17 automatically grants a non-superuser `CREATEROLE` creator
`ADMIN TRUE, SET FALSE, INHERIT FALSE` membership in a role it creates. The
bootstrap superuser is the grantor. Supabase identifies that grantor as
`supabase_admin` on hosted projects and states that `postgres` cannot remove
or change this automatic membership. A `REVOKE role FROM postgres` issued by
`postgres` can remove a membership it granted to itself for ownership transfer,
but leaves the `supabase_admin` grant. See
[PostgreSQL role attributes](https://www.postgresql.org/docs/17/role-attributes.html)
and [Supabase's hosted membership explanation](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922).

`SET FALSE` prevents `postgres` from immediately switching into the new role;
`INHERIT FALSE` prevents automatic use of its object privileges. Neither
changes `ADMIN TRUE`. The admin option lets `postgres` grant itself `SET TRUE`
or grant the role to another role. Thus the absence of immediate privilege
use is a real control, but it is not an immutable isolation boundary against
`postgres`. [PostgreSQL GRANT semantics](https://www.postgresql.org/docs/17/sql-grant.html).

The prior hosted catalog inspection showed `postgres` has `CREATEROLE` and
is not a superuser. No role creation was attempted for FuelShift. The behavior
above is documented platform behavior, not an observed M001 outcome.

## Risk and security boundary

If a trusted `postgres` operator, compromised `postgres` credential, or process
with equivalent administrative power grants `fuelshift_rpc_owner` to
`authenticated`, `anon`, `authenticator`, or another untrusted role with
`SET TRUE` or inheritance, the dedicated function-owner boundary is lost.
The recipient could potentially exercise owner privileges, change owned
functions, or make the functions run with a different privilege arrangement.
The exact effects depend on the granted membership options and other object
privileges; no such grant exists or was tested. A grant to an ordinary app
role would directly violate v1.1. Therefore require catalog checks that no
app role is a member, that the surviving `postgres` grant is `SET FALSE` and
`INHERIT FALSE`, and that the function owner has only the intended privileges.

This risk sits inside the trusted-administrator boundary if `postgres` is
treated as a fully trusted infrastructure operator: it already owns the
profile table, has `BYPASSRLS`, and can alter database objects. In that
threat model, the automatic admin membership does not confer a new practical
ability to a lower-trust principal. It still contradicts the **current M001
zero-membership assertion** and the review document's promise that temporary
membership is removed entirely. Accepting a narrowly specified residual
`postgres` membership is an architecture decision, not a routine SQL fix.
It needs explicit FuelShift owner approval and a revision to the v1.1-derived
security invariant before SQL changes or installation.

## Genuine alternatives

1. **Platform-superuser provisioning:** An authorized Supabase platform
   administrator could create the NOLOGIN owner role as `supabase_admin`.
   PostgreSQL's non-superuser CREATEROLE auto-grant rule would not give
   `postgres` a residual admin membership. The administrator would also need
   to arrange function ownership and any temporary SET/CREATE grants, then
   remove them and verify memberships. This preserves the zero-membership
   target in principle, but access to this support workflow and willingness
   to perform it are **unverified**. Do not assume the ordinary CLI can do it.
2. **Separate non-superuser creator:** A different role with CREATEROLE would
   receive its own automatic ADMIN membership. This moves the residual
   authority; it does not meet a literal zero-membership invariant.
3. **Keep `postgres` as trusted administrator:** Permit exactly its automatic
   `ADMIN TRUE, SET FALSE, INHERIT FALSE` grant while prohibiting every app,
   gateway, and ordinary-user membership. The temporary self-granted SET
   membership must still be removed. This may be acceptable within the
   trusted-administrator boundary but **requires explicit owner approval**.
   Merely deleting the zero-membership assertion is insufficient; replace it
   with exact grantor/option and negative app-membership checks.

No fallback to a `postgres`-owned or BYPASSRLS function owner is recommended.
The function owner must retain the v1.1 role attributes and separate table
ownership. A support-created role is useful only if its lifecycle and ownership
transfers can be verified, not because its creator has a different name.

## Recommended decision and required approval

Seek a documented Supabase platform-superuser provisioning path if literal
zero membership is non-negotiable. If it is unavailable, the practical
proposal is to accept only the platform-granted `postgres` ADMIN membership with
`SET FALSE` and `INHERIT FALSE`, given the existing trusted infrastructure
boundary, and to strengthen catalog verification accordingly. The owner must
explicitly choose between these options before M001 is revised. Until then,
the exact M001 is blocked by its final assertion.

Still unverified: the actual migration `current_user` on CLI 3.4.0, exact
automatic membership row after creation, whether Supabase offers privileged
provisioning, actual temporary-grant cleanup, and all real-JWT authorization.

M001 NOT EXECUTED
