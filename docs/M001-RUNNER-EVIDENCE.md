# CLI 3.4.0 runner evidence — 1 December 2026

This is source inspection and offline classification, not a hosted execution trace.

Installed package metadata: `C:/Users/nobil/AppData/Roaming/npm/node_modules/supabase/package.json`, version 3.4.0; platform package also 3.4.0. A version command was attempted but failed because its telemetry write outside the workspace was denied. No database command was invoked.

Public release tag `v3.4.0` resolves to `ac6b3b6b68d76e1a70d5f9b0073fea7524b80374` (tag object `744e62c71e7eff3c2ed2e3e1eef0aeb6018b53e7`). Source downloaded read-only into ignored `tmp/cli/source`. This establishes release-source behavior; the installed binary was not rebuilt or cryptographically reproduced from it.

## Connection identity

[db-config.layer.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/db-config.layer.ts#L281) mints a login role through the Management API when needed. This is a remote side effect even before migration application, so no such connection was attempted.

[db-connection.sql-pg.layer.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/db-connection.sql-pg.layer.ts#L51) defines `SET SESSION ROLE postgres`. `needsRoleStepDown` (line 86) removes a pooler tenant suffix and recognizes `cli_login_*` and `supabase_admin`; line 707 limits this to remote connections. The pool verify hook (line 580) applies it to every new physical connection before use; lines 896–903 fail connection setup if the explicit step-down fails. Batch checkout also preserves this behavior. A password connection directly as postgres already has that current_user. Arbitrary custom connection users are not all forcibly converted to postgres.

Consequently, on the intended hosted temporary-login or direct-postgres path, successful connection setup makes migration current_user **postgres**, while session_user can remain the temporary login role. M001 does not switch roles. The initial `current_user` assertion is retained. This target's actual session has NOT been observed during this task; the previous read-only user's identity is not evidence for this path.

## Transaction and history

[push.handler.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/commands/db/push/push.handler.ts) resolves connection/config and delegates to [db-push-core.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/db-push-core.ts). The latter can update configured Vault secrets before applying files; a later approved invocation must use `--skip-vault` and omit seed/custom-role flags for this scope. No push, migration up, or dry run was run here.

[migration-apply.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/migration-apply.ts#L479) has three paths: explicit no-transaction directive; authored transaction-control statements; ordinary batches. Authored BEGIN/COMMIT run sequentially, then history is written afterward. Thus the old M001 could commit before its version row. It is inaccurate to describe 3.4.0 as simply nesting an unconditional BEGIN around every file.

For the revised M001, `flushBatch(true)` appends any role restore and the history insert to the same operation array (lines 495–532). No statement is pipeline-incompatible, so no intermediate flush occurs. [PgBatchQuery.submit](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/db-connection.sql-pg.layer.ts#L276) emits Parse/Bind/Describe/Execute for each operation, followed by one Sync. PostgreSQL's extended protocol provides the implicit transaction: an error aborts that transaction and later operations are skipped until Sync. M001 DDL/assertions and its version row therefore belong to the same transaction on this path. See [PostgreSQL 17 protocol flow](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY).

[createMigrationTable](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/migration-history.ts#L101) provisions/updates the history schema separately in its own transaction before the file. An empty history table can therefore remain after M001 fails. Earlier files in a multi-file run are not rolled back with a later file. A lost connection after commit can leave the client uncertain: inspect catalog/history before any retry. Do not bypass assertions or mark a failed file applied.

The normal splitter preserves dollar-quoted function/DO bodies. The actual release splitter and classification predicates were executed offline against revised M001 by `scripts/check-m001-runner.mjs`: **41 statements; zero transaction controls; zero pipeline-incompatible statements; no opt-out directive**. The SQL parser separately accepted all 41 statements using PostgreSQL 18 grammar. Neither test evaluates the PL/pgSQL assertion bodies or hosted privileges.

## Config and remaining evidence

[db-config.read.ts](https://github.com/supabase/cli/blob/ac6b3b6b68d76e1a70d5f9b0073fea7524b80374/apps/cli/src/command-internal/db-config.read.ts#L22) supplies defaults for a missing config file, while malformed configuration aborts. Therefore old config-diff failures do not prove db push requires config.toml. No local config was generated or pushed.

Release tests for authored transactions, batches, failed history writes, and role restoration were inspected, not executed. No hosted SQL, real transaction rollback, role grant/cleanup, RLS, ACL, or JWT test was performed. Source findings remove the earlier unknown about the intended runner code path, but do not establish successful installation on the sole project.
