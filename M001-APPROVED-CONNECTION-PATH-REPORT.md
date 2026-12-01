# M001 Approved Migration Connection Path Report

**Verdict: `UNVERIFIED`** — Supabase CLI `3.4.0` provides a safe, non-temporary-role `postgres` connection mechanism (proven in CLI source), **but no pre-existing database credential or already-authorized connection is configured locally**, and live `postgres` authentication, IPv4/IPv6 reachability, and `current_user = 'postgres'` cannot be verified under this read-only, no-credential, no-SQL investigation.

- **Date:** 2026-12-01 (Asia/Calcutta)
- **Workspace:** `C:\Users\nobil\FuelShift`
- **Target project:** `myejcmouwulpsmwvbbcz`
- **Migration SHA256:** `665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`
- **CLI version / source:** `3.4.0` (`tmp/cli/source`, commit `ac6b3b6b68d76e1a70d5f9b0073fea7524b80374`)

---

## 1. Local Connection Configuration & Environment Inventory (Names Only)

Inspected without printing or requesting any secret values:

- **Workspace `.env*` files:** Only `.env.example` exists (no `.env`, `.env.local`, `.env.development`, or `supabase/.env`).
- **Supabase configuration:** `supabase/config.toml`, `supabase/roles.sql`, and seed SQL files are all absent.
- **`supabase/.temp/project-ref`:** `myejcmouwulpsmwvbbcz`.
- **`supabase/.temp/pooler-url` (parsed URL structure only, password status checked without revealing secret):**
  - `protocol`: `postgresql:`
  - `username`: `postgres.myejcmouwulpsmwvbbcz`
  - `hasPassword`: `false`
  - `host`: `aws-0-ap-northeast-2.pooler.supabase.com:5432`
  - `port`: `5432`
  - `pathname`: `/postgres`
- **Shell environment variables (presence only):**
  - `SUPABASE_DB_PASSWORD`: unset (`False`)
  - `SUPABASE_DB_URL`: unset (`False`)
  - `SUPABASE_ACCESS_TOKEN`: unset (`False`)
  - `SUPABASE_YES`: unset (`False`)
  - `POSTGRES_URL`: unset (`False`)
  - `DATABASE_URL`: unset (`False`)
  - `PGPASSWORD`: unset (`False`)
  - `PGPASSFILE`: unset (`False`)
  - `PGHOST`: unset (`False`)
  - `PGUSER`: unset (`False`)
- **libpq password files:** `%USERPROFILE%\.pgpass` = `False`; `%APPDATA%\postgresql\pgpass.conf` = `False`.

**Finding:** No pre-existing approved `postgres` password or authenticated DB URL is stored locally or set in the current environment. Running `supabase db push --remote` without supplying a database password at execution time would fall back to `initLoginRole` (temporary login role creation).

---

## 2. Supported CLI 3.4.0 Non-Temp-Role Connection Paths

Direct inspection of `tmp/cli/source` establishes two supported paths in CLI `3.4.0` that authenticate as `postgres` **without** initializing a temporary login role:

### Option 1 (Preferred): Linked Target + Ephemeral `SUPABASE_DB_PASSWORD`
- **Command:**
  ```powershell
  supabase db push --remote=myejcmouwulpsmwvbbcz --skip-vault
  ```
- **How CLI 3.4.0 resolves the connection:**
  1. `resolveTarget` (`target/resolve-target.ts:107-111`) resolves `target.kind = "linked"` for `myejcmouwulpsmwvbbcz`.
  2. `resolveLinkedPassword` (`db-config.layer.ts:488-527`) reads `CLI_CONFIG_LINKED_KEYS` (`cli-config-key-annotations.ts:217-226`) in precedence: `--password` flag > `SUPABASE_DB_PASSWORD` (shell env) > project `.env*`.
  3. `resolveLinkedConn` (`db-config.layer.ts:650-716`) first probes `db.myejcmouwulpsmwvbbcz.supabase.co:5432` as `user: "postgres"` with `passfile=` (disabling `.pgpass`). If reachable and `direct.password.length > 0`, it returns `direct` immediately **without calling `initLoginRole`** (line 686).
  4. If the direct host is unreachable (e.g., IPv6-only direct host on an IPv4 network), it falls back to `resolvePoolerConn` (`db-config.layer.ts:546-599`), uses `supabase/.temp/pooler-url` (`postgres.myejcmouwulpsmwvbbcz@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`), pins Supabase TLS (`pinSupabaseTls`, `supabase-tls.ts:25-36`), and when `password.length > 0` returns `{ ...poolerConn, password }` **without calling `initLoginRole`** (line 591).

### Option 2: Explicit Passwordless Pooler URL + Ephemeral `PGPASSWORD`
- **Command:**
  ```powershell
  supabase db push --remote=postgresql://postgres.myejcmouwulpsmwvbbcz@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres --skip-vault
  ```
  *(Note: CLI 3.4.0 replaces the deprecated hidden `--db-url` flag with `--remote=<url>`, per `target-flags.ts:129-134`, `remote-value.ts:49-54`. `SUPABASE_DB_URL` is not read as a target selector by `db push`; `cli-config-key-annotations.ts:312` scopes it to `"functions runtime env"`.)*
- **How CLI 3.4.0 resolves the connection:**
  1. `resolveTarget` classifies `--remote=<url>` as `target.kind = "db-url"` (`resolve-target.ts:100-102`).
  2. `resolveConnection` (`db-config.layer.ts:958-1010`) routes `db-url` to `resolveDbUrl` and **never enters `withLinkedRuntime`**, so `initLoginRole` and the Management API layer cannot be invoked at all.
  3. `parseConnectionString` -> `resolveLibpqPassword` (`db-config.parse.ts:291-304`) reads `PGPASSWORD` from the shell environment when the URL omits an embedded password, and `pinSupabaseTls` enforces `sslmode: "require"` with the bundled Supabase root CA.
  4. Note that `--password` cannot be passed alongside `--remote=<url>` (`target-password.ts:10-25`).

*(Why not `supabase migration up`? Per `supabase migration up --help` and `up.handler.ts:53,118`, `migration up` does not accept `--password` or `--skip-vault` and unconditionally invokes `upsertVaultSecrets`.)*

---

## 3. Supplying Credentials Securely (No Files, History, Logs, or Reports)

Both `SUPABASE_DB_PASSWORD` (Option 1) and `PGPASSWORD` (Option 2) can be supplied strictly in process memory at execution time without touching project files, shell history, logs, or reports:

- **Avoid CLI arguments (`--password=...` or `postgres://user:pass@...`):** Passing credentials in command arguments exposes them in OS process command lines (`argv`) and interactive shell history (`PSReadLine` `ConsoleHost_history.txt`).
- **Use process-scoped environment injection instead:**
  - An authorized operator reads the password interactively via a masked prompt (e.g., PowerShell `Read-Host -AsSecureString` converted in memory only for the child process, or injected by a secret manager into the single execution environment), sets `SUPABASE_DB_PASSWORD` (Option 1) or `PGPASSWORD` (Option 2) in process memory, executes `supabase db push ... --skip-vault`, and immediately clears the variable from process memory in a `finally` block.
  - CLI telemetry only records flag presence/redacted values (`push.command.ts:76`), and `db-config.layer.ts` does not echo `SUPABASE_DB_PASSWORD` or `PGPASSWORD` values to stdout/stderr.

---

## 4. Temp-Role, Seed, Vault, Custom-Role & Migration-Scope Guarantees

With `supabase db push --remote=myejcmouwulpsmwvbbcz --skip-vault` (with non-empty `SUPABASE_DB_PASSWORD`) or `supabase db push --remote=postgresql://postgres.myejcmouwulpsmwvbbcz@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres --skip-vault` (with non-empty `PGPASSWORD`):

- **Temporary login role:** **Not initialized.** Both paths bypass `initLoginRole` when a non-empty password is present (`db-config.layer.ts:591,686,1003-1010`).
- **Only M001 applied:** Do **not** pass `--include-all`. Only `supabase/migrations/20261201000100_m001_foundation.sql` exists locally.
- **Seeds:** **Not run.** `includeSeed` defaults to `false` (`push.handler.ts:67`) and no seed files exist.
- **Custom roles:** **Not run.** `includeRoles` defaults to `false` (`push.command.ts:26-29`) and `supabase/roles.sql` does not exist.
- **Vault:** **Not touched.** `--skip-vault` sets `resolveVaultSecrets = false` and `includeVault = false` (`push.handler.ts:56,98`; `db-push-core.ts:264`), and `supabase/config.toml` does not exist.
- **Unrelated setup note:** Before applying M001's batch, `db-push-core.ts:136` calls `listRemoteMigrations(session)`, which initializes `supabase_migrations.schema_migrations` if absent, and `db-push-core.ts:228` prompts for interactive mutation confirmation unless `--yes` (or `SUPABASE_YES`) is set.

---

## 5. How the Migration Runner Maintains `current_user = 'postgres'`

- In `db-connection.sql-pg.layer.ts:86-89`, `needsRoleStepDown(user)` strips any `.{ref}` pooler tenant suffix and returns `true` **only** for `supabase_admin` or `cli_login_*`:
  - For `user = "postgres"` (direct) or `user = "postgres.myejcmouwulpsmwvbbcz"` (pooler), `base` is `"postgres"`, so `needsRoleStepDown` returns **`false`**.
  - Consequently `stepDownRequired` is `false`, `session.restoreRoleSql` is `undefined`, and no `SET SESSION ROLE postgres` statement is needed or injected (`db-connection.sql-pg.layer.ts:1056-1057`).
- The session connects directly as PostgreSQL role `postgres`, so both `current_user` and `session_user` are expected to be `postgres`.
- `migration-apply.ts:581-585` clears prior session settings (`RESET ALL` / `search_path`) before M001's batch and submits all 39 statements + `INSERT_MIGRATION_VERSION` in one `PgBatchQuery` extended-query batch (`migration-apply.ts:494-551`).
- M001's opening `DO $$` block (`20261201000100_m001_foundation.sql:8-10`) independently fails closed if `current_user <> 'postgres'`.

---

## 6. Available Evidence vs. Unverified Items

### Established from Read-Only Evidence
- `supabase/.temp/project-ref` and `supabase/.temp/pooler-url` are configured for `myejcmouwulpsmwvbbcz` (`postgres.myejcmouwulpsmwvbbcz@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`, no stored password).
- CLI `3.4.0` source proves both Option 1 (`--remote=myejcmouwulpsmwvbbcz --skip-vault` + `SUPABASE_DB_PASSWORD`) and Option 2 (`--remote=<pooler-url> --skip-vault` + `PGPASSWORD`) avoid `initLoginRole`, Vault updates, seeds, and custom roles, and run with `stepDownRequired = false` as `postgres`.
- Only `20261201000100_m001_foundation.sql` (`665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629`) is pending.

### Unverified (Requires Execution-Time Credential & Live Connection)
- **No approved credential is currently present in the local environment**, so an already-authenticated `postgres` connection does not yet exist locally.
- **Direct host vs. pooler reachability and TLS verification** (`db.myejcmouwulpsmwvbbcz.supabase.com:5432` TCP reachability, `aws-0-ap-northeast-2.pooler.supabase.com:5432` network-restriction/IP allowlist acceptance) are untested.
- **Live PostgreSQL authentication and `current_user = 'postgres'`** on the actual migration session remain **UNVERIFIED** until an authorized operator supplies the `postgres` password in memory and executes with explicit approval.
