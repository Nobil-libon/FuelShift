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
assert.equal(sha256('supabase/migrations/20261201000200_m002_config_and_audit.sql'), '62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3');
assert.equal(sha256('supabase/migrations/20261201000300_m003_shift_domain.sql'), 'BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0');
assert.equal(sha256('supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql'), 'D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D');
assert.equal(sha256('supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql'), '9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40');
assert.equal(sha256('supabase/migrations/20261201000600_m006_manager_review_approval.sql'), '3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248');

const m007Path = 'supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql';
const sql = fs.readFileSync(m007Path, 'utf8');
const statements = split.splitAndTrim(sql);
const tree = await parser.parse(sql);

assert.equal(statements.length, tree.stmts.length);
assert.equal(statements.filter(classify.hasTransactionControl).length, 0);
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0);
assert.ok(!sql.includes('-- pg-delta: transaction=false'));
assert.ok(!sql.includes('auth.uid'));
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
