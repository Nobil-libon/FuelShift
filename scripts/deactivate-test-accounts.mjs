import crypto from 'node:crypto';
import {
  ACCOUNT_KIND_TEST_ONLY,
  assertIsTestOnlyAuthUser,
  assertNoClientSecretExposure,
  formatSafeError,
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

  const targets = [];
  for (const spec of manifest) {
    const authUser = existingByEmail.get(spec.normalizedEmail);
    if (!authUser) continue;
    assertIsTestOnlyAuthUser(authUser, spec.normalizedEmail);
    targets.push({ ...spec, id: authUser.id });
  }

  if (targets.length === 0) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          projectRef: target.projectRef,
          mode: target.mode,
          operatorRef,
          deactivated: [],
          message: 'No TEST_ONLY accounts present to deactivate.',
        },
        null,
        2,
      ),
    );
    return;
  }

  const idListSql = targets.map((t) => sqlUuid(t.id)).join(', ');
  const preCheck = runSqlViaSupabaseCli({
    ...target,
    workdir: opts.workdir,
    remoteDb: opts.remoteDb,
    readOnly: true,
    sql: `SELECT id::text, full_name, role::text, is_active FROM public.profiles WHERE id IN (${idListSql});`,
  });
  const profileMap = new Map((preCheck.rows ?? []).map((row) => [row.id, row]));

  for (const t of targets) {
    const profile = profileMap.get(t.id);
    if (profile && !String(profile.full_name).startsWith(TEST_NAME_PREFIX)) {
      throw new Error(
        `SAFETY ABORT: Profile ${t.id} (${profile.full_name}) lacks "${TEST_NAME_PREFIX}" marker.`,
      );
    }
  }

  // Deactivate active TEST_ONLY profiles and record ADMIN PROFILE_DEACTIVATED audit atomically
  const sqlBlocks = targets
    .filter((t) => profileMap.has(t.id))
    .map((t) => {
      const profile = profileMap.get(t.id);
      if (!profile.is_active) {
        return '';
      }
      const reqId = crypto.randomUUID();
      const beforeJson = JSON.stringify({
        is_active: true,
        role: profile.role,
        account_kind: ACCOUNT_KIND_TEST_ONLY,
      });
      const afterJson = JSON.stringify({
        is_active: false,
        role: profile.role,
        account_kind: ACCOUNT_KIND_TEST_ONLY,
      });
      return `
  UPDATE public.profiles SET is_active = false WHERE id = ${sqlUuid(t.id)} AND is_active = true AND full_name LIKE ${sqlLiteral(`${TEST_NAME_PREFIX}%`)};
  IF FOUND THEN
    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark
    ) VALUES (
      NULL, NULL, 'ADMIN'::public.audit_actor_kind, ${sqlLiteral(operatorRef)}, ${sqlUuid(reqId)},
      'PROFILE_DEACTIVATED'::public.audit_action, 'PROFILE'::public.audit_entity_type, ${sqlLiteral(t.id)},
      ${sqlLiteral(beforeJson)}::pg_catalog.jsonb, ${sqlLiteral(afterJson)}::pg_catalog.jsonb, 'Audited TEST_ONLY account deactivation'
    );
  END IF;`;
    })
    .filter(Boolean);

  if (sqlBlocks.length > 0) {
    // Single DO block executes atomically in an implicit PostgreSQL transaction (required by supabase db query prepared mode)
    const sql = `DO $$\nBEGIN\n${sqlBlocks.join('\n')}\nEND $$;`;
    runSqlViaSupabaseCli({
      ...target,
      workdir: opts.workdir,
      remoteDb: opts.remoteDb,
      readOnly: false,
      sql,
    });
  }

  // Ban Auth logins after DB profile deactivation succeeds (no email/reset links triggered)
  const results = [];
  for (const t of targets) {
    await updateTestAuthUser(target.supabaseUrl, serviceRoleKey, t.id, {
      ban_duration: '876000h',
      app_metadata: {
        account_kind: ACCOUNT_KIND_TEST_ONLY,
        purpose: 'qa-smoke-only',
        deactivated_by: operatorRef,
      },
    });
    results.push({
      id: t.id,
      email: t.normalizedEmail,
      role: t.role,
      profile_deactivated: profileMap.has(t.id),
      auth_login_banned: true,
    });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        projectRef: target.projectRef,
        mode: target.mode,
        operatorRef,
        deactivated: results,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(formatSafeError(err));
  process.exit(1);
});
