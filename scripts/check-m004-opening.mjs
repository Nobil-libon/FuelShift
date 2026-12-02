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
  'M002 must remain at verified hash',
);
assert.equal(
  sha256('supabase/migrations/20261201000300_m003_shift_domain.sql'),
  '845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52',
  'M003 must remain at verified hash',
);

const m004Path = 'supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql';
const sql = fs.readFileSync(m004Path, 'utf8');
assert.ok(!/\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i.test(sql), 'no invalid pg_catalog SQL keyword or alias type qualification');
const statements = split.splitAndTrim(sql);
const tree = await parser.parse(sql);

assert.equal(statements.length, tree.stmts.length, 'splitter count must match PostgreSQL parser count');
assert.equal(statements.filter(classify.hasTransactionControl).length, 0, 'no top-level transaction control');
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0, 'no pipeline-incompatible statements');
assert.ok(!sql.includes('-- pg-delta: transaction=false'), 'no transaction opt-out');
assert.ok(!sql.includes('auth.uid'), 'no runtime auth.uid() dependency');
assert.ok(!sql.includes("has_function_privilege('PUBLIC'"), 'must use lowercase public pseudo-role literal');
assert.equal((sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? []).length, 3);
assert.ok(!/\bFLOAT(?:4|8)?\b|\bDOUBLE\s+PRECISION\b|\bREAL\b/i.test(sql), 'no floating-point types');
for (const plBody of sql.matchAll(/LANGUAGE plpgsql[\s\S]*?AS \$\$([\s\S]*?)\$\$/g)) {
  assert.ok(!/\bEXECUTE\b/i.test(plBody[1]), 'no dynamic SQL EXECUTE inside PL/pgSQL body');
}

const functions = [
  { name: 'private.iso_utc(', sig: 'private.iso_utc(timestamptz)' },
  { name: 'private.shift_summary_dto(', sig: 'private.shift_summary_dto(public.shifts)' },
  { name: 'private.reading_dto(', sig: 'private.reading_dto(public.shift_readings)' },
  { name: 'private.collection_dto(', sig: 'private.collection_dto(public.shift_collections)' },
  { name: 'private.shift_detail_dto(', sig: 'private.shift_detail_dto(uuid)' },
  { name: 'private.resolve_nozzle_opening(', sig: 'private.resolve_nozzle_opening(uuid)' },
  { name: 'public.open_shift(', sig: 'public.open_shift(uuid)' },
  { name: 'public.get_station_availability(', sig: 'public.get_station_availability()' },
  { name: 'public.get_current_shift(', sig: 'public.get_current_shift()' },
];

for (const fn of functions) {
  const fnPos = sql.indexOf(`CREATE FUNCTION ${fn.name}`);
  const revokePos = sql.indexOf(`REVOKE ALL ON FUNCTION ${fn.sig} FROM PUBLIC, anon, authenticated, service_role;`);
  const ownerPos = sql.indexOf(`ALTER FUNCTION ${fn.sig} OWNER TO fuelshift_rpc_owner;`);
  assert.ok(fnPos >= 0 && revokePos > fnPos && ownerPos > revokePos, `revoke must precede ownership transfer for ${fn.sig}`);
  assert.ok(!sql.includes(`GRANT EXECUTE ON FUNCTION ${fn.sig}`), `no premature EXECUTE grant on ${fn.sig}`);
}

assert.equal((sql.match(/SECURITY DEFINER SET search_path = ''/g) ?? []).length, functions.length);

// Station-first lock before unresolved/nozzle checks in open_shift
const openBody = sql.slice(sql.indexOf('CREATE FUNCTION public.open_shift('), sql.indexOf('CREATE FUNCTION public.get_station_availability('));
const lockPos = openBody.indexOf('FROM public.system_settings WHERE id = 1 FOR UPDATE');
const rolePos = openBody.indexOf('private.active_role()');
const ledgerPos = openBody.indexOf('FROM private.mutation_requests');
const unresolvedPos = openBody.indexOf('FROM public.shifts');
const nozzleLockPos = openBody.indexOf('FROM public.nozzles');
assert.ok(lockPos > 0 && rolePos > lockPos && ledgerPos > rolePos && unresolvedPos > ledgerPos && nozzleLockPos > unresolvedPos);

for (const bodyMatch of sql.matchAll(/LANGUAGE sql[\s\S]*?AS \$\$([\s\S]*?)\$\$/g)) {
  await parser.parse(bodyMatch[1]);
}

console.log(`PASS: ${m004Path} (SHA256=${sha256(m004Path)}, statements=${statements.length}, grammar=${tree.version})`);
