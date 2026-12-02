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

assert.equal(
  sha256('supabase/migrations/20261201000100_m001_foundation.sql'),
  '665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629',
  'M001 must remain unmodified',
);
assert.equal(
  sha256('supabase/migrations/20261201000200_m002_config_and_audit.sql'),
  '72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610',
  'M002 must match verified hash',
);
assert.equal(
  sha256('supabase/migrations/20261201000300_m003_shift_domain.sql'),
  '845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52',
  'M003 must remain at verified hash',
);
assert.equal(
  sha256('supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql'),
  '8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9',
  'M004 opening migration must match verified hash',
);
assert.equal(
  sha256('supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql'),
  '86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9',
  'M005 draft/reconciliation migration must match verified hash',
);

const m006Path = 'supabase/migrations/20261201000600_m006_manager_review_approval.sql';
const sql = fs.readFileSync(m006Path, 'utf8');
assert.ok(!/\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i.test(sql), 'no invalid pg_catalog SQL keyword or alias type qualification');
const statements = split.splitAndTrim(sql);
const tree = await parser.parse(sql);

assert.equal(statements.length, tree.stmts.length, 'splitter count must match PostgreSQL parser count');
assert.equal(statements.filter(classify.hasTransactionControl).length, 0, 'no top-level transaction control');
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0, 'no pipeline-incompatible statements');
assert.ok(!sql.includes('-- pg-delta: transaction=false'), 'no transaction opt-out');
assert.ok(!sql.includes('auth.uid'), 'no runtime auth.uid() dependency');
assert.ok(!sql.includes("has_function_privilege('PUBLIC'"), 'must use lowercase public pseudo-role literal');
assert.equal((sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? []).length, 5);
assert.ok(!/\bFLOAT(?:4|8)?\b|\bDOUBLE\s+PRECISION\b|\bREAL\b/i.test(sql), 'no floating-point types');
assert.ok(!/\bDELETE\s+FROM\b/i.test(sql) && !/\bTRUNCATE\b/i.test(sql), 'no DELETE or TRUNCATE paths');

for (const plBody of sql.matchAll(/LANGUAGE plpgsql[\s\S]*?AS \$\$([\s\S]*?)\$\$/g)) {
  assert.ok(!/\bEXECUTE\b/i.test(plBody[1]), 'no dynamic SQL EXECUTE inside PL/pgSQL body');
}

const functions = [
  { name: 'private.parse_positive_bigid(', sig: 'private.parse_positive_bigid(text)' },
  { name: 'private.parse_review_remark(', sig: 'private.parse_review_remark(text)' },
  { name: 'private.audit_dto(', sig: 'private.audit_dto(public.shift_audit_logs)' },
  { name: 'public.get_manager_pending_reviews(', sig: 'public.get_manager_pending_reviews(text, integer)' },
  { name: 'public.get_shift_detail(', sig: 'public.get_shift_detail(uuid)' },
  { name: 'public.get_shift_audit(', sig: 'public.get_shift_audit(uuid, text, integer)' },
  { name: 'public.return_shift(', sig: 'public.return_shift(uuid, uuid, integer, text)' },
  { name: 'public.approve_shift(', sig: 'public.approve_shift(uuid, uuid, integer, text)' },
];

for (const fn of functions) {
  const fnPos = sql.indexOf(`CREATE FUNCTION ${fn.name}`);
  const revokePos = sql.indexOf(`REVOKE ALL ON FUNCTION ${fn.sig} FROM PUBLIC, anon, authenticated, service_role;`);
  const ownerPos = sql.indexOf(`ALTER FUNCTION ${fn.sig} OWNER TO fuelshift_rpc_owner;`);
  assert.ok(fnPos >= 0 && revokePos > fnPos && ownerPos > revokePos, `revoke must precede ownership transfer for ${fn.sig}`);
  assert.ok(!sql.includes(`GRANT EXECUTE ON FUNCTION ${fn.sig}`), `no premature EXECUTE grant on ${fn.sig}`);
}

assert.equal((sql.match(/SECURITY DEFINER SET search_path = ''/g) ?? []).length, functions.length);

// Verify read RPCs are strictly read-only, STABLE, and lock-free.
for (const readName of [
  'public.get_manager_pending_reviews(',
  'public.get_shift_detail(',
  'public.get_shift_audit(',
]) {
  const start = sql.indexOf(`CREATE FUNCTION ${readName}`);
  const endFn = sql.indexOf('REVOKE ALL ON FUNCTION ' + readName.replace('(', ''), start);
  const body = sql.slice(start, endFn);
  assert.ok(body.includes('LANGUAGE plpgsql STABLE SECURITY DEFINER'), `${readName} must be STABLE`);
  assert.ok(!body.includes('FOR UPDATE'), `${readName} must not acquire row locks`);
  assert.ok(!body.includes('INSERT INTO'), `${readName} must not write audit or ledger`);
  assert.ok(!body.includes('UPDATE '), `${readName} must not mutate state`);
}

// Verify station-first lock order and deterministic child lock order in return_shift and approve_shift.
for (const mutName of ['public.return_shift(', 'public.approve_shift(']) {
  const start = sql.indexOf(`CREATE FUNCTION ${mutName}`);
  const endFn = sql.indexOf('REVOKE ALL ON FUNCTION ' + mutName.replace('(', ''), start);
  const body = sql.slice(start, endFn);
  const lockStation = body.indexOf('FROM public.system_settings WHERE id = 1 FOR UPDATE');
  const roleCheck = body.indexOf('private.active_role()');
  const ledgerCheck = body.indexOf('FROM private.mutation_requests');
  const lockShift = body.indexOf('FROM public.shifts WHERE id = p_id FOR UPDATE');
  const lockReadings = body.indexOf('FROM public.shift_readings');
  const lockCollections = body.indexOf('FROM public.shift_collections');
  const updateShift = body.indexOf('UPDATE public.shifts');
  const auditInsert = body.indexOf('INSERT INTO public.shift_audit_logs');
  const ledgerInsert = body.indexOf('INSERT INTO private.mutation_requests');

  assert.ok(
    lockStation > 0 &&
      roleCheck > lockStation &&
      ledgerCheck > roleCheck &&
      lockShift > ledgerCheck &&
      lockReadings > lockShift &&
      lockCollections > lockReadings &&
      updateShift > lockCollections &&
      auditInsert > updateShift &&
      ledgerInsert > auditInsert,
    `${mutName} station -> role -> ledger -> shift -> readings -> collections -> update -> audit -> ledger order failed`,
  );
}

console.log(`PASS: ${m006Path} (SHA256=${sha256(m006Path)}, statements=${statements.length}, grammar=${tree.version})`);
