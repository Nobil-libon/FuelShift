import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
// Run only against a fresh, disposable local stack. Credentials stay in ignored tmp/.
const config = JSON.parse(readFileSync('tmp/navigation-stack-status.json','utf8').replace(/^\uFEFF/,''));
if(config.API_URL !== 'http://127.0.0.1:54321') throw new Error('Local only');
const count = execFileSync('docker', ['exec','supabase_db_local-supabase','psql','-U','postgres','-d','postgres','-Atc','SELECT (SELECT count(*) FROM public.profiles)+(SELECT count(*) FROM public.nozzles)+(SELECT count(*) FROM public.shifts)'], { encoding: 'utf8' }).trim();
if (count !== '0') throw new Error('Account setup requires an empty disposable stack; existing data is not reset.');
const request = async (path, body, key = config.SECRET_KEY, token = key) => {
  const r = await fetch(config.API_URL + path, {method: 'POST', headers: {apikey: key, Authorization: `Bearer ${token}`, 'Content-Type':'application/json'}, body: JSON.stringify(body)});
  const value = await r.json(); if(!r.ok) throw new Error(`Local request failed: ${r.status}`); return value;
};
const accounts = {};
for (const [name,role] of [['attendant','ATTENDANT'],['other','ATTENDANT'],['manager','MANAGER']]) {
  const password = randomBytes(24).toString('base64url');
  const email = `navigation-${name}-${Date.now()}@example.test`;
  const user = await request('/auth/v1/admin/users', {email,password,email_confirm:true});
  const sql = `BEGIN; INSERT INTO public.profiles(id,full_name,role,is_active) VALUES ('${user.id}','Navigation ${name}','${role}',true); INSERT INTO public.shift_audit_logs(actor_kind,operator_ref,request_id,action,entity_type,entity_id,after_data,remark) VALUES ('ADMIN','local-navigation-audit','${randomUUID()}','PROFILE_PROVISIONED','PROFILE','${user.id}','{}','Disposable local test account'); COMMIT;`;
  execFileSync('docker',['exec','supabase_db_local-supabase','psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',sql], {stdio:'pipe'});
  const session = await request('/auth/v1/token?grant_type=password',{email,password},config.PUBLISHABLE_KEY);
  accounts[name] = { email,password,id:user.id,session };
}
const manager = accounts.manager.session.access_token;
for(const [code,product,price,initial] of [['P01','PETROL','101.00','1000.000'],['D01','DIESEL','90.00','2000.000']]) {
  const value = await request('/rest/v1/rpc/create_nozzle',{p_request_id:randomUUID(),p_code:code,p_product:product,p_price_text:price,p_initial_text:initial},config.PUBLISHABLE_KEY,manager);
  if(!value.ok) throw new Error(`Seed nozzle: ${value.code}`);
}
await request('/rest/v1/rpc/set_threshold',{p_request_id:randomUUID(),p_amount_text:'100.00'},config.PUBLISHABLE_KEY,manager);
writeFileSync('tmp/navigation-accounts.json',JSON.stringify(accounts));
console.log('Created three local-only test accounts and two nozzles. No credentials logged.');
