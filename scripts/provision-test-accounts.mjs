import {
  ACCOUNT_KIND_TEST_ONLY,
  assertIsTestOnlyAuthUser,
  assertNoClientSecretExposure,
  createConfirmedTestAuthUser,
  deterministicAuditRequestId,
  formatSafeError,
  generateUniquePassword,
  getNormalizedTestAccounts,
  listAllAuthUsersByEmail,
  parseCliArgs,
  runSqlViaSupabaseCli,
  sqlLiteral,
  sqlUuid,
  TEST_NAME_PREFIX,
  updateTestAuthUser,
  validateOperatorRef,
  validateProjectTarget,
} from './lib/test-accounts-admin.mjs';

function isAuthUserBanned(authUser) {
  if (!authUser?.banned_until) return false;
  const ts = Date.parse(authUser.banned_until);
  return Number.isFinite(ts) && ts > Date.now();
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const operatorRef = validateOperatorRef(opts.operator);
  const serviceRoleKey = assertNoClientSecretExposure(process.env);
  const target = validateProjectTarget({
    supabaseUrl: process.env.SUPABASE_URL,
    confirmProject: opts.confirmProject,
    workdir: opts.workdir,
    remoteDb: opts.remoteDb,
    allowHostedTestAccounts: opts.allowHostedTestAccounts,
  });

  const manifest = getNormalizedTestAccounts();
  const existingByEmail = await listAllAuthUsersByEmail(target.supabaseUrl, serviceRoleKey);

  // Pre-check Auth & DB BEFORE any mutation: never overwrite non-test accounts or silently unban deactivated ones
  const existingIds = [];
  for (const spec of manifest) {
    const existing = existingByEmail.get(spec.normalizedEmail);
    if (existing) {
      assertIsTestOnlyAuthUser(existing, spec.normalizedEmail);
      existingIds.push(existing.id);
    }
  }

  let preProfileMap = new Map();
  if (existingIds.length > 0) {
    const preCheck = runSqlViaSupabaseCli({
      ...target,
      workdir: opts.workdir,
      remoteDb: opts.remoteDb,
      readOnly: true,
      sql: `SELECT id::text, full_name, role::text, is_active FROM public.profiles WHERE id IN (${existingIds.map(sqlUuid).join(', ')});`,
    });
    preProfileMap = new Map((preCheck.rows ?? []).map((row) => [row.id, row]));
    for (const spec of manifest) {
      const existing = existingByEmail.get(spec.normalizedEmail);
      const existingProfile = existing ? preProfileMap.get(existing.id) : null;
      if (existingProfile) {
        if (!String(existingProfile.full_name).startsWith(TEST_NAME_PREFIX)) {
          throw new Error(
            `SAFETY ABORT: Profile ${existing.id} (${existingProfile.full_name}) lacks "${TEST_NAME_PREFIX}" marker.`,
          );
        }
        if (existingProfile.role !== spec.role) {
          throw new Error(
            `SAFETY ABORT: Profile ${existing.id} has role "${existingProfile.role}", expected "${spec.role}". Roles are immutable.`,
          );
        }
        if (opts.rotatePasswords && (!existingProfile.is_active || isAuthUserBanned(existing))) {
          throw new Error(
            `SAFETY ABORT: Refusing to rotate password for deactivated/banned TEST_ONLY user ${spec.normalizedEmail}.`,
          );
        }
      } else if (opts.rotatePasswords && existing && isAuthUserBanned(existing)) {
        throw new Error(
          `SAFETY ABORT: Refusing to rotate password for banned TEST_ONLY user ${spec.normalizedEmail}.`,
        );
      }
    }
  }

  // Create missing Auth users with unique CSPRNG passwords; do NOT rotate existing passwords on retry unless --rotate-passwords is set
  const resolved = [];
  const ephemeralCredentials = [];
  for (const spec of manifest) {
    let authUser = existingByEmail.get(spec.normalizedEmail);
    let authAction = 'EXISTING_UNCHANGED';
    if (!authUser) {
      const uniquePassword = generateUniquePassword(24);
      authUser = await createConfirmedTestAuthUser(
        target.supabaseUrl,
        serviceRoleKey,
        spec.normalizedEmail,
        uniquePassword,
      );
      authAction = 'CREATED_CONFIRMED';
      ephemeralCredentials.push({
        email: spec.normalizedEmail,
        role: spec.role,
        password: uniquePassword,
        reason: 'CREATED',
      });
    } else if (opts.rotatePasswords) {
      const rotatedPassword = generateUniquePassword(24);
      authUser = await updateTestAuthUser(target.supabaseUrl, serviceRoleKey, authUser.id, {
        password: rotatedPassword,
        email_confirm: true,
        app_metadata: {
          account_kind: ACCOUNT_KIND_TEST_ONLY,
          purpose: 'qa-smoke-only',
        },
      });
      authAction = 'ROTATED_EXPLICITLY';
      ephemeralCredentials.push({
        email: spec.normalizedEmail,
        role: spec.role,
        password: rotatedPassword,
        reason: 'ROTATED',
      });
    }
    resolved.push({
      ...spec,
      id: authUser.id,
      authAction,
    });
  }

  const idListSql = resolved.map((r) => sqlUuid(r.id)).join(', ');

  // Atomic idempotent transaction inserting public.profiles + PROFILE_PROVISIONED ADMIN audit rows
  const blocks = resolved.map((r) => {
    const reqId = deterministicAuditRequestId(`provision:${target.projectRef}:${r.id}:${r.role}`);
    const afterDataJson = JSON.stringify({
      full_name: r.fullName,
      role: r.role,
      is_active: true,
      account_kind: ACCOUNT_KIND_TEST_ONLY,
      email_normalized: r.normalizedEmail,
    });
    return `
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = ${sqlUuid(r.id)}) THEN
    INSERT INTO public.profiles (id, full_name, role, is_active)
    VALUES (${sqlUuid(r.id)}, ${sqlLiteral(r.fullName)}, ${sqlLiteral(r.role)}::public.role, true);
  ELSE
    PERFORM 1 FROM public.profiles
    WHERE id = ${sqlUuid(r.id)} AND full_name LIKE ${sqlLiteral(`${TEST_NAME_PREFIX}%`)} AND role = ${sqlLiteral(r.role)}::public.role;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Refusing to mutate non-test or role-mismatched profile %', ${sqlLiteral(r.id)};
    END IF;
  END IF;

  INSERT INTO public.shift_audit_logs (
    shift_id, actor_id, actor_kind, operator_ref, request_id,
    action, entity_type, entity_id, before_data, after_data, remark
  )
  VALUES (
    NULL, NULL, 'ADMIN'::public.audit_actor_kind, ${sqlLiteral(operatorRef)}, ${sqlUuid(reqId)},
    'PROFILE_PROVISIONED'::public.audit_action, 'PROFILE'::public.audit_entity_type, ${sqlLiteral(r.id)},
    NULL, ${sqlLiteral(afterDataJson)}::pg_catalog.jsonb, 'Audited TEST_ONLY account provisioning'
  )
  ON CONFLICT (request_id, action, entity_id) WHERE actor_kind = 'ADMIN'::public.audit_actor_kind DO NOTHING;`;
  });

  // Single DO block executes atomically in an implicit PostgreSQL transaction (required by supabase db query prepared mode)
  const sql = `DO $$\nBEGIN\n${blocks.join('\n')}\nEND $$;`;
  runSqlViaSupabaseCli({
    ...target,
    workdir: opts.workdir,
    remoteDb: opts.remoteDb,
    readOnly: false,
    sql,
  });

  const postCheck = runSqlViaSupabaseCli({
    ...target,
    workdir: opts.workdir,
    remoteDb: opts.remoteDb,
    readOnly: true,
    sql: `SELECT p.id::text, p.full_name, p.role::text, p.is_active, EXISTS (
      SELECT 1 FROM public.shift_audit_logs a
      WHERE a.actor_kind = 'ADMIN' AND a.action = 'PROFILE_PROVISIONED' AND a.entity_id = p.id::text
    ) AS has_provision_audit
    FROM public.profiles p WHERE p.id IN (${idListSql}) ORDER BY p.role, p.full_name;`,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        projectRef: target.projectRef,
        mode: target.mode,
        operatorRef,
        credentials_generated_count: ephemeralCredentials.length,
        accounts: resolved.map((r) => {
          const dbRow = (postCheck.rows ?? []).find((x) => x.id === r.id);
          return {
            id: r.id,
            email: r.normalizedEmail,
            full_name: dbRow?.full_name ?? r.fullName,
            role: dbRow?.role ?? r.role,
            is_active: dbRow?.is_active ?? null,
            has_provision_audit: dbRow?.has_provision_audit ?? false,
            auth_action: r.authAction,
          };
        }),
      },
      null,
      2,
    ),
  );

  if (ephemeralCredentials.length > 0) {
    console.error('\n======================================================================');
    console.error('SECURITY WARNING — ONE-TIME TEST_ONLY CREDENTIALS (DISPLAYED ONCE)');
    console.error('======================================================================');
    console.error('These cryptographically generated passwords are NOT stored in any file,');
    console.error('database audit row, JSON output, or Git. Save transiently in your');
    console.error('password manager/session, clear terminal scrollback after testing,');
    console.error('and NEVER paste them into commits, logs, tickets, or chat.');
    console.error('----------------------------------------------------------------------');
    for (const item of ephemeralCredentials) {
      console.error(`[${item.reason}] ${item.role.padEnd(9)} ${item.email}  password=${item.password}`);
      item.password = '';
    }
    ephemeralCredentials.length = 0;
    console.error('======================================================================\n');
  }
}

main().catch((err) => {
  console.error(formatSafeError(err));
  process.exit(1);
});
