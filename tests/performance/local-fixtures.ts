import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';

export const localConfig = JSON.parse(readFileSync('tmp/navigation-stack-status.json', 'utf8').replace(/^\uFEFF/, ''));
if (localConfig.API_URL !== 'http://127.0.0.1:54321') throw new Error('Tests require loopback Supabase.');
export const accounts = JSON.parse(readFileSync('tmp/navigation-accounts.json', 'utf8'));
export const fixture = JSON.parse(readFileSync('tmp/navigation-fixture.json', 'utf8'));
export type TestActor = 'attendant' | 'manager' | 'other';

export async function authenticate(context: BrowserContext, actor: TestActor) {
  await context.addCookies([{ name: 'sb-127-auth-token',
    value: 'base64-' + Buffer.from(JSON.stringify(accounts[actor].session)).toString('base64url'),
    domain: '127.0.0.1', path: '/', sameSite: 'Lax' }]);
}

export async function localRequest(actor: TestActor | null, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(localConfig.API_URL + path, {
    method, headers: {
      apikey: localConfig.PUBLISHABLE_KEY,
      ...(actor ? { Authorization: `Bearer ${accounts[actor].session.access_token}` } : {}),
      'Content-Type': 'application/json',
    }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

export async function rpc(actor: TestActor, fn: string, body: unknown = {}) {
  return (await localRequest(actor, '/rest/v1/rpc/' + fn, 'POST', body)).body;
}
