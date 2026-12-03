import { readFileSync, writeFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('tmp/navigation-stack-status.json', 'utf8').replace(/^\uFEFF/, ''));
if (config.API_URL !== 'http://127.0.0.1:54321') throw new Error('Loopback Supabase required.');
const accounts = JSON.parse(readFileSync('tmp/navigation-accounts.json', 'utf8'));
for (const account of Object.values(accounts)) {
  const response = await fetch(config.API_URL + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: config.PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  if (!response.ok) throw new Error(`Local session refresh failed (${response.status}).`);
  account.session = await response.json();
  if (account.session.user.id !== account.id) throw new Error('Local fixture identity changed.');
}
writeFileSync('tmp/navigation-accounts.json', JSON.stringify(accounts));
console.log('Refreshed local test sessions; no credentials logged.');
