import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
// Creates one submitted shift via the real local RPCs for before/after measurements.
const config=JSON.parse(readFileSync('tmp/navigation-stack-status.json','utf8').replace(/^\uFEFF/,''));
if(config.API_URL!=='http://127.0.0.1:54321')throw new Error('Local only');
const accounts=JSON.parse(readFileSync('tmp/navigation-accounts.json','utf8'));
async function rpc(fn,body){
 const r=await fetch(config.API_URL+'/rest/v1/rpc/'+fn,{method:'POST',headers:{apikey:config.PUBLISHABLE_KEY,Authorization:'Bearer '+accounts.attendant.session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const v=await r.json();if(!v.ok)throw new Error(fn+': '+v.code);return v.data;
}
const current=await rpc('get_current_shift',{});
const opened=current.shift ?? await rpc('open_shift',{p_request_id:randomUUID()});
if (opened.shift.status !== 'SUBMITTED') {
  const saved=await rpc('save_shift_draft',{p_request_id:randomUUID(),p_id:opened.shift.id,p_expected_version:opened.shift.version,p_readings:opened.readings.map(r=>({nozzle_id:r.nozzle_id,closing:r.opening})),p_collections:{cash:'0.00',upi:'0.00',card:'0.00'}});
  await rpc('submit_shift',{p_request_id:randomUUID(),p_id:saved.shift.id,p_expected_version:saved.shift.version});
}
writeFileSync('tmp/navigation-fixture.json',JSON.stringify({shiftId:opened.shift.id}));
console.log('Local submitted-shift fixture ready.');
