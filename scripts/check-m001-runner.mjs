import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const root = 'tmp/cli/source/apps/cli/src/command-internal/';
const load = (source, context = {}) => {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, ...context });
  return exports;
};
// Execute the exact release's dependency-free SQL splitter. No SQL connection exists.
const split = load(fs.readFileSync(root + 'sql-split.ts', 'utf8'));
const apply = fs.readFileSync(root + 'migration-apply.ts', 'utf8');
const begin = apply.indexOf('const CREATE_INDEX_CONCURRENTLY_PATTERN');
const end = apply.indexOf('const ROLE_REVERT_PATTERN');
assert.ok(begin > 0 && end > begin);
const classify = load(apply.slice(begin, end), { trimLeadingSqlComments: split.trimLeadingSqlComments });
const sql = fs.readFileSync('supabase/migrations/20261201000100_m001_foundation.sql', 'utf8');
const statements = split.splitAndTrim(sql);
assert.equal(statements.length, 39);
assert.equal(statements.filter(classify.hasTransactionControl).length, 0);
assert.equal(statements.filter(classify.isPipelineIncompatible).length, 0);
assert.ok(!sql.includes('-- pg-delta: transaction=false'));
assert.equal((sql.match(/ALTER DEFAULT PRIVILEGES/g) ?? []).length, 7);
assert.equal((sql.match(/CREATE TABLE /g) ?? []).length, 1);
assert.equal((sql.match(/CREATE FUNCTION /g) ?? []).length, 3);
assert.equal((sql.match(/SECURITY DEFINER SET search_path = ''/g) ?? []).length, 2);
assert.ok(sql.includes("CREATE TYPE public.role AS ENUM ('ATTENDANT','MANAGER')"));
console.log(`PASS: CLI 3.4.0 splitter classified ${statements.length} M001 statements; no transaction control or pipeline split; 7 default protections, 1 table, 3 functions, 2 fixed-path definers.`);
// Regression: grants/trigger creation must precede ownership transfer under INHERIT FALSE.
for (const signature of ['private.active_role()', 'public.get_my_profile()']) {
  assert.ok(sql.indexOf(`GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`) < sql.indexOf(`ALTER FUNCTION ${signature} OWNER TO fuelshift_rpc_owner;`));
}
assert.ok(sql.indexOf('CREATE TRIGGER guard_profile_mutation') < sql.indexOf('ALTER FUNCTION private.guard_profile_mutation() OWNER TO fuelshift_rpc_owner;'));
console.log('PASS: grants and trigger creation precede ownership transfer.');
