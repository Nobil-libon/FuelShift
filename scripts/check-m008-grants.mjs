import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const parser = require('../tmp/tooling/node_modules/pgsql-parser');

const cliRoot = 'tmp/cli/source/apps/cli/src/command-internal/';
const loadTs = (source, context = {}) => {
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, ...context },
  );
  return exports;
};

const split = loadTs(fs.readFileSync(cliRoot + 'sql-split.ts', 'utf8'));
const apply = fs.readFileSync(cliRoot + 'migration-apply.ts', 'utf8');
const begin = apply.indexOf('const CREATE_INDEX_CONCURRENTLY_PATTERN');
const end = apply.indexOf('const ROLE_REVERT_PATTERN');
assert.ok(begin > 0 && end > begin);
const classify = loadTs(apply.slice(begin, end), {
  trimLeadingSqlComments: split.trimLeadingSqlComments,
});

const sha256 = (filePath) =>
  crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();

// Verify M001-M007 remain byte-for-byte unmodified
assert.equal(sha256('supabase/migrations/20261201000100_m001_foundation.sql'), '665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629');
assert.equal(sha256('supabase/migrations/20261201000200_m002_config_and_audit.sql'), '72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610');
assert.equal(sha256('supabase/migrations/20261201000300_m003_shift_domain.sql'), 'BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0');
assert.equal(sha256('supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql'), 'ABE1412D9DB0BB0282E56828B4E270630B6BF81E32EE72139E97474D285F7D3F');
assert.equal(sha256('supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql'), '664F12C37B8596E69623A26C6555BEFE114EA50AB0625CF3CF78A949B1DC603D');
assert.equal(sha256('supabase/migrations/20261201000600_m006_manager_review_approval.sql'), '11720AD66785025DA2FF65A21C0995F0B2BCCD45AD5C1C3683E72668192A911E');
assert.equal(sha256('supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql'), 'DD73A008F7F83A36FE71531DE3A5BB8FE5BFFBCAD0BB8F9D3AF9F319C5F7E7D6');

const m008Path = 'supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql';
const sql = fs.readFileSync(m008Path, 'utf8');
const statements = split.splitAndTrim(sql);
const tree = await parser.parse(sql);

const sqlNoComments = sql.replace(/^--.*$/gm, '');
const astJson = JSON.stringify(tree.stmts);

assert.equal(statements.length, tree.stmts.length);
assert.equal(statements.filter(classify.hasTransactionControl).length, 0);
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0);
assert.ok(!sql.includes('-- pg-delta: transaction=false'));
assert.ok(!sql.includes("has_function_privilege('PUBLIC'"), 'must use lowercase public pseudo-role literal');
assert.equal((sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? []).length, 3);
assert.equal((sql.match(/pg_catalog\.has_function_privilege\('service_role',/g) ?? []).length, 3);
assert.ok(!astJson.includes('"AlterFunctionStmt"') && !/\bALTER\s+FUNCTION\b/i.test(sqlNoComments), 'M008 must not change function ownership');
assert.ok(!/\bCREATE\s+(POLICY|TRIGGER|FUNCTION|TABLE)\b/i.test(sqlNoComments), 'M008 must not modify RLS/triggers/schema');
assert.ok(!/\bGRANT\s+.*\bTO\s+(PUBLIC|anon|service_role)\b/i.test(sqlNoComments), 'Never grant PUBLIC, anon, or service_role');
assert.ok(
  !/\bGRANT\s+fuelshift_rpc_owner\s+TO\s+(?!postgres\s+WITH\s+ADMIN\s+FALSE,\s+INHERIT\s+FALSE,\s+SET\s+TRUE\s+GRANTED\s+BY\s+postgres;)/i.test(
    sqlNoComments,
  ),
  'M008 may only grant temporary postgres-owned SET membership on fuelshift_rpc_owner',
);
assert.ok(
  !/\bREVOKE\s+fuelshift_rpc_owner\s+FROM\s+postgres\s*;/i.test(sqlNoComments),
  'M008 must qualify REVOKE fuelshift_rpc_owner FROM postgres WITH GRANTED BY postgres',
);

const grantTempIdx = sql.indexOf(
  'GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;',
);
const setRoleIdx = sql.indexOf('SET ROLE fuelshift_rpc_owner;');
const activeCheckIdx = sql.indexOf("current_user <> 'fuelshift_rpc_owner'");
const firstFnAclIdx = sql.indexOf('REVOKE ALL ON FUNCTION ');
const lastFnAclIdx = sql.lastIndexOf('GRANT EXECUTE ON FUNCTION ');
const resetRoleIdx = sql.indexOf('RESET ROLE;');
const revokeTempIdx = sql.indexOf('REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;');
const postResetCheckIdx = sql.indexOf('M008 failed to restore role to postgres');

assert.ok(
  grantTempIdx > 0 &&
    setRoleIdx > grantTempIdx &&
    activeCheckIdx > setRoleIdx &&
    firstFnAclIdx > activeCheckIdx &&
    lastFnAclIdx > firstFnAclIdx &&
    resetRoleIdx > lastFnAclIdx &&
    revokeTempIdx > resetRoleIdx &&
    postResetCheckIdx > revokeTempIdx,
  'M008 must enforce precondition -> temp GRANT -> SET ROLE -> active role check -> all function ACLs -> RESET ROLE -> REVOKE temp membership -> post-reset verification order',
);
assert.ok(
  sql.includes("m.grantor") &&
    sql.includes("grantor_role.rolname = 'supabase_admin'") &&
    sql.includes("m.admin_option IS TRUE") &&
    sql.includes("m.set_option IS FALSE") &&
    sql.includes("m.inherit_option IS FALSE"),
  'M008 must verify original supabase_admin M001 membership both before and after temporary role switch',
);

const expectedPublicRpcs = [
  'public.get_my_profile()',
  'public.set_threshold(uuid, text)',
  'public.change_price(uuid, uuid, text)',
  'public.create_nozzle(uuid, text, public.product, text, text)',
  'public.update_nozzle(uuid, uuid, jsonb)',
  'public.open_shift(uuid)',
  'public.get_station_availability()',
  'public.get_current_shift()',
  'public.preview_meter_sales(uuid, integer, jsonb)',
  'public.preview_reconciliation(uuid, integer, jsonb, jsonb)',
  'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)',
  'public.submit_shift(uuid, uuid, integer)',
  'public.get_manager_pending_reviews(text, integer)',
  'public.get_shift_detail(uuid)',
  'public.get_shift_audit(uuid, text, integer)',
  'public.return_shift(uuid, uuid, integer, text)',
  'public.approve_shift(uuid, uuid, integer, text)',
  'public.get_dashboard()',
  'public.get_active_nozzles(text, integer)',
  'public.get_shift_history(public.status, text, integer)',
];

for (const sig of expectedPublicRpcs) {
  const rev = sql.indexOf(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, service_role;`);
  const gr = sql.indexOf(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`);
  assert.ok(rev >= 0 && gr > rev, `M008 must revoke PUBLIC/anon/service_role before granting authenticated on ${sig}`);
}

const grantMatches = [...sql.matchAll(/^GRANT EXECUTE ON FUNCTION ([^;]+) TO authenticated;$/gm)].map((m) => m[1]);
assert.equal(grantMatches.length, 22, 'Exactly 20 public RPCs + 2 RLS policy helpers may be granted to authenticated');
for (const granted of grantMatches) {
  assert.ok(
    expectedPublicRpcs.includes(granted) ||
      granted === 'private.active_role()' ||
      granted === 'private.can_read_shift(uuid)',
    `Unexpected GRANT EXECUTE target in M008: ${granted}`,
  );
}

console.log(`PASS: ${m008Path} (SHA256=${sha256(m008Path)}, statements=${statements.length}, grammar=${tree.version})`);
