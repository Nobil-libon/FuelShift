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

const m001Path = 'supabase/migrations/20261201000100_m001_foundation.sql';
const m002Path = 'supabase/migrations/20261201000200_m002_config_and_audit.sql';
const m003Path = 'supabase/migrations/20261201000300_m003_shift_domain.sql';

const sha256 = (filePath) =>
  crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();

assert.equal(
  sha256(m001Path),
  '665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629',
  'M001 must remain unmodified',
);

async function validateMigration(filePath, expected) {
  const sql = fs.readFileSync(filePath, 'utf8');
  const statements = split.splitAndTrim(sql);
  const tree = await parser.parse(sql);

  assert.equal(statements.length, tree.stmts.length, `${filePath}: splitter count must match PostgreSQL parser count`);
  assert.equal(statements.filter(classify.hasTransactionControl).length, 0, `${filePath}: no top-level transaction control`);
  assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0, `${filePath}: no pipeline-incompatible statements`);
  assert.ok(!sql.includes('-- pg-delta: transaction=false'), `${filePath}: no transaction opt-out`);
  assert.ok(!sql.includes('auth.uid'), `${filePath}: no runtime auth.uid() dependency`);
  assert.ok(!/pg_catalog\.has_function_privilege\('PUBLIC'/i.test(sql.replace(/'public'/g, '')), `${filePath}: invalid uppercase 'PUBLIC' role literal`);
  if (filePath.includes('m002_config_and_audit.sql')) {
    assert.equal((sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? []).length, 4);
  }
  for (const plBody of sql.matchAll(/LANGUAGE plpgsql[\s\S]*?AS \$\$([\s\S]*?)\$\$/g)) {
    assert.ok(!/\bEXECUTE\b/i.test(plBody[1]), `${filePath}: no dynamic SQL EXECUTE inside PL/pgSQL body`);
  }
  assert.ok(!/\bFLOAT(?:4|8)?\b|\bDOUBLE\s+PRECISION\b|\bREAL\b/i.test(sql), `${filePath}: no floating-point types`);

  for (const table of expected.tables) {
    assert.ok(sql.includes(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`), `${filePath}: missing ENABLE RLS on ${table}`);
    assert.ok(sql.includes(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`), `${filePath}: missing FORCE RLS on ${table}`);
    assert.ok(
      sql.includes(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated, service_role;`),
      `${filePath}: missing broad REVOKE on ${table}`,
    );
  }

  for (const fn of expected.functions) {
    assert.ok(sql.includes(`CREATE FUNCTION ${fn.name}`), `${filePath}: missing function ${fn.name}`);
    const fnPos = sql.indexOf(`CREATE FUNCTION ${fn.name}`);
    const ownerPos = sql.indexOf(`ALTER FUNCTION ${fn.sig} OWNER TO fuelshift_rpc_owner;`);
    const revokePos = sql.indexOf(`REVOKE ALL ON FUNCTION ${fn.sig} FROM PUBLIC, anon, authenticated, service_role;`);
    assert.ok(fnPos >= 0 && revokePos > fnPos && ownerPos > revokePos, `${filePath}: revoke must precede ownership transfer for ${fn.sig}`);
    if (fn.trigger) {
      const trigPos = sql.indexOf(`EXECUTE FUNCTION ${fn.sig};`);
      assert.ok(trigPos > revokePos && ownerPos > trigPos, `${filePath}: trigger creation must precede ownership transfer for ${fn.sig}`);
    }
    if (fn.grantAuthenticated) {
      const grantPos = sql.indexOf(`GRANT EXECUTE ON FUNCTION ${fn.sig} TO authenticated;`);
      assert.ok(grantPos > revokePos && ownerPos > grantPos, `${filePath}: authenticated grant must precede ownership transfer for ${fn.sig}`);
    } else {
      assert.ok(!sql.includes(`GRANT EXECUTE ON FUNCTION ${fn.sig}`), `${filePath}: ${fn.sig} must not grant premature EXECUTE`);
    }
  }

  const createGrantPos = sql.indexOf('GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;');
  const createRevokePos = sql.indexOf('REVOKE CREATE ON SCHEMA public, private FROM fuelshift_rpc_owner;');
  const memberGrantPos = sql.indexOf('GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;');
  const memberRevokePos = sql.indexOf('REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;');
  assert.ok(memberGrantPos >= 0 && createGrantPos > memberGrantPos && createRevokePos > createGrantPos && memberRevokePos > createRevokePos);

  for (const bodyMatch of sql.matchAll(/LANGUAGE sql[\s\S]*?AS \$\$([\s\S]*?)\$\$/g)) {
    await parser.parse(bodyMatch[1]);
  }
  assert.ok(
    !/\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i.test(sql),
    `${filePath}: must not schema-qualify SQL keywords or parser alias types`,
  );

  console.log(`PASS: ${filePath} (SHA256=${sha256(filePath)}, statements=${statements.length}, grammar=${tree.version})`);
}

await validateMigration(m002Path, {
  tables: ['public.system_settings', 'public.nozzles', 'public.shift_audit_logs', 'private.mutation_requests'],
  functions: [
    { name: 'private.guard_system_settings_mutation()', sig: 'private.guard_system_settings_mutation()', trigger: true },
    { name: 'private.guard_nozzles_mutation()', sig: 'private.guard_nozzles_mutation()', trigger: true },
    { name: 'private.guard_append_only()', sig: 'private.guard_append_only()', trigger: true },
    { name: 'private.parse_strict_decimal(', sig: 'private.parse_strict_decimal(text, integer, integer)' },
    { name: 'private.nozzle_dto(', sig: 'private.nozzle_dto(public.nozzles)' },
    { name: 'private.settings_dto(', sig: 'private.settings_dto(public.system_settings)' },
    { name: 'public.set_threshold(', sig: 'public.set_threshold(uuid, text)' },
    { name: 'public.change_price(', sig: 'public.change_price(uuid, uuid, text)' },
    { name: 'public.create_nozzle(', sig: 'public.create_nozzle(uuid, text, public.product, text, text)' },
    { name: 'public.update_nozzle(', sig: 'public.update_nozzle(uuid, uuid, jsonb)' },
  ],
});

await validateMigration(m003Path, {
  tables: ['public.shifts', 'public.shift_readings', 'public.shift_collections'],
  functions: [
    { name: 'private.can_read_shift(', sig: 'private.can_read_shift(uuid)', grantAuthenticated: true },
    { name: 'private.guard_nozzle_lifecycle()', sig: 'private.guard_nozzle_lifecycle()', trigger: true },
    { name: 'private.guard_shifts_mutation()', sig: 'private.guard_shifts_mutation()', trigger: true },
    { name: 'private.guard_shift_readings_mutation()', sig: 'private.guard_shift_readings_mutation()', trigger: true },
    { name: 'private.guard_shift_collections_mutation()', sig: 'private.guard_shift_collections_mutation()', trigger: true },
  ],
});
