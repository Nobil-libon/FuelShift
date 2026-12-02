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

assert.equal(sha256('supabase/migrations/20261201000100_m001_foundation.sql'), '665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629');
assert.equal(sha256('supabase/migrations/20261201000200_m002_config_and_audit.sql'), '72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610');
assert.equal(sha256('supabase/migrations/20261201000300_m003_shift_domain.sql'), '845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52');
assert.equal(sha256('supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql'), '8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9');
assert.equal(sha256('supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql'), '86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9');
assert.equal(sha256('supabase/migrations/20261201000600_m006_manager_review_approval.sql'), 'B1559AAB45571465A479A88ABD24460319774C041A808798E96B7AE66080EA0F');

const m007Path = 'supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql';
const sql = fs.readFileSync(m007Path, 'utf8');
assert.ok(!/\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i.test(sql), 'no invalid pg_catalog SQL keyword or alias type qualification');
const statements = split.splitAndTrim(sql);
const tree = await parser.parse(sql);

assert.equal(statements.length, tree.stmts.length);
assert.equal(statements.filter(classify.hasTransactionControl).length, 0);
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0);
assert.ok(!sql.includes('-- pg-delta: transaction=false'));
assert.ok(!sql.includes('auth.uid'));
assert.ok(!sql.includes("has_function_privilege('PUBLIC'"), 'must use lowercase public pseudo-role literal');
assert.equal((sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? []).length, 3);
assert.ok(!/\bFLOAT(?:4|8)?\b|\bDOUBLE\s+PRECISION\b|\bREAL\b/i.test(sql));
assert.ok(!/\bFOR\s+UPDATE\b/i.test(sql), 'read-only RPCs must not acquire FOR UPDATE locks');
assert.ok(!/\b(INSERT\s+INTO|UPDATE\s+public|DELETE\s+FROM|TRUNCATE)\b/i.test(sql), 'read-only RPCs must not mutate tables');

const functions = [
  { name: 'public.get_dashboard(', sig: 'public.get_dashboard()' },
  { name: 'public.get_active_nozzles(', sig: 'public.get_active_nozzles(text, integer)' },
  { name: 'public.get_shift_history(', sig: 'public.get_shift_history(public.status, text, integer)' },
];

for (const fn of functions) {
  const fnPos = sql.indexOf(`CREATE FUNCTION ${fn.name}`);
  const revokePos = sql.indexOf(`REVOKE ALL ON FUNCTION ${fn.sig} FROM PUBLIC, anon, authenticated, service_role;`);
  const ownerPos = sql.indexOf(`ALTER FUNCTION ${fn.sig} OWNER TO fuelshift_rpc_owner;`);
  assert.ok(fnPos >= 0 && revokePos > fnPos && ownerPos > revokePos, `revoke must precede ownership for ${fn.sig}`);
  assert.ok(!sql.includes(`GRANT EXECUTE ON FUNCTION ${fn.sig}`), `no premature EXECUTE grant on ${fn.sig}`);
}
assert.equal((sql.match(/SECURITY DEFINER SET search_path = ''/g) ?? []).length, functions.length);

console.log(`PASS: ${m007Path} (SHA256=${sha256(m007Path)}, statements=${statements.length}, grammar=${tree.version})`);
