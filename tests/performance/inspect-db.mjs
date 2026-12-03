// Read-only catalog/EXPLAIN inspection of the fixed disposable container.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const config = JSON.parse(readFileSync('tmp/navigation-stack-status.json','utf8').replace(/^\uFEFF/,''));
if (config.API_URL !== 'http://127.0.0.1:54321') throw new Error('Local only');
const accounts = JSON.parse(readFileSync('tmp/navigation-accounts.json','utf8'));
const { shiftId } = JSON.parse(readFileSync('tmp/navigation-fixture.json','utf8'));
for (const id of [shiftId, accounts.manager.id]) if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid fixture');
const sql = `
BEGIN READ ONLY;
SELECT json_build_object(
  'rls_tables', (SELECT json_agg(json_build_object('schema',n.nspname,'table',c.relname,'enabled',c.relrowsecurity,'forced',c.relforcerowsecurity)) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','private') AND c.relkind='r'),
  'rpc_grants', (SELECT json_agg(json_build_object('name',p.proname,'owner',r.rolname,'security_definer',p.prosecdef,'settings',p.proconfig,'authenticated',has_function_privilege('authenticated',p.oid,'EXECUTE'),'anon',has_function_privilege('anon',p.oid,'EXECUTE'),'service_role',has_function_privilege('service_role',p.oid,'EXECUTE'))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='public'),
  'app_table_write_grants', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','private') AND c.relkind='r' AND (has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('anon',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE'))),
  'rpc_owner', (SELECT json_build_object('login',rolcanlogin,'inherit',rolinherit,'bypass_rls',rolbypassrls) FROM pg_roles WHERE rolname='fuelshift_rpc_owner')
);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '${accounts.manager.id}';
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_dashboard();
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_shift_history(NULL,NULL,20);
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_manager_pending_reviews(NULL,20);
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_shift_detail('${shiftId}');
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_shift_audit('${shiftId}',NULL,20);
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_active_nozzles(NULL,50);
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_manager_daily_summary(NULL);
ROLLBACK;
`;
const output = execFileSync('docker', ['exec','-i','supabase_db_local-supabase','psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-At'], { input: sql, encoding: 'utf8' });
writeFileSync('tmp/navigation-database.txt', output);
const catalog = JSON.parse(output.split('\n').find(line => line.startsWith('{')));
if (catalog.app_table_write_grants !== 0 || catalog.rpc_grants.length !== 21 || !catalog.rls_tables.every(t => t.enabled && t.forced)) throw new Error('Catalog checks failed');
if (catalog.rpc_grants.some(r => !r.authenticated || r.anon || r.service_role || !r.security_definer || r.owner !== 'fuelshift_rpc_owner' || !r.settings?.includes('search_path=""'))) throw new Error('RPC grants check failed');
console.log(JSON.stringify({ tables: catalog.rls_tables.length, securedPublicRPCs: catalog.rpc_grants.length, directWriteGrants: catalog.app_table_write_grants, rpcOwner: catalog.rpc_owner, localExecutionTimes: output.match(/Execution Time: [\d.]+ ms/g) }, null, 2));
