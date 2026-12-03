import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { accounts, authenticate, fixture, localRequest, rpc } from './local-fixtures';

test('real RLS, RPC permissions, ownership and direct-write denial', async ({ page, context }) => {
  const anon = await localRequest(null, '/rest/v1/rpc/get_my_profile', 'POST', {});
  expect(anon.status).toBe(401);
  for (const actor of ['attendant', 'other', 'manager'] as const) {
    const own = await rpc(actor, 'get_my_profile');
    expect(own.ok).toBe(true);
    expect(own.data.id).toBe(accounts[actor].id);
    const directWrite = await localRequest(actor, `/rest/v1/shifts?id=eq.${fixture.shiftId}`, 'PATCH', { version: 999 });
    expect(directWrite.status).toBe(403);
  }
  expect((await rpc('other', 'get_shift_detail', { p_id: fixture.shiftId })).code).toBe('NOT_FOUND');
  expect((await rpc('other', 'get_shift_audit', { p_shift_id: fixture.shiftId })).code).toBe('NOT_FOUND');
  expect((await localRequest('other', `/rest/v1/shifts?id=eq.${fixture.shiftId}&select=id`)).body).toEqual([]);
  expect((await rpc('attendant', 'get_manager_pending_reviews')).code).toBe('FORBIDDEN');
  expect((await rpc('attendant', 'set_threshold', { p_request_id: randomUUID(), p_amount_text: '99.00' })).code).toBe('FORBIDDEN');
  expect((await rpc('manager', 'open_shift', { p_request_id: randomUUID() })).code).toBe('FORBIDDEN');
  const ownAudit = await rpc('attendant', 'get_shift_audit', { p_shift_id: fixture.shiftId });
  expect(ownAudit.ok).toBe(true);
  expect(ownAudit.data.items.every((event: { actor_kind: string; shift_id: string }) => event.actor_kind === 'APP' && event.shift_id === fixture.shiftId)).toBe(true);
  await authenticate(context, 'other');
  await page.goto(`/attendant/history/${fixture.shiftId}`);
  await expect(page.getByRole('region', { name: 'Attendant workspace' }).getByRole('alert')).toContainText('Shift not found');
  await expect(page.getByRole('heading', { name: 'Permitted Audit History' })).toHaveCount(0);
});

test('daily summaries and PDF downloads retain real manager/owner authorization', async ({ page, context }) => {
  expect((await rpc('manager', 'get_manager_daily_summary')).ok).toBe(true);
  expect((await rpc('attendant', 'get_manager_daily_summary')).code).toBe('FORBIDDEN');
  expect((await localRequest(null, '/rest/v1/rpc/get_manager_daily_summary', 'POST', {})).status).toBe(401);
  const url = `/api/shifts/${fixture.shiftId}/pdf`;
  expect((await page.request.get(url)).status()).toBe(401);
  await authenticate(context, 'other');
  expect((await page.request.get(url)).status()).toBe(404);
  await context.clearCookies();
  await authenticate(context, 'attendant');
  const pdf = await page.request.get(url);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect(pdf.headers()['cache-control']).toContain('no-store');
  expect((await pdf.body()).subarray(0, 7).toString()).toMatch(/^%PDF-1\./);
});

test('inactive profiles reject old sessions and password login; malformed sessions fail closed', async ({ page, context }) => {
  const id = accounts.other.id as string;
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid local fixture ID');
  const setActive = (active: boolean) => execFileSync('docker', ['exec', 'supabase_db_local-supabase', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
    `BEGIN; UPDATE public.profiles SET is_active=${active} WHERE id='${id}'; INSERT INTO public.shift_audit_logs(actor_kind,operator_ref,request_id,action,entity_type,entity_id,after_data,remark) VALUES ('ADMIN','local-navigation-audit','${randomUUID()}','${active ? 'PROFILE_ACTIVATED' : 'PROFILE_DEACTIVATED'}','PROFILE','${id}','{}','Local inactive-profile regression'); COMMIT;`], { stdio: 'pipe' });
  setActive(false);
  try {
    expect((await rpc('other', 'get_my_profile')).ok).toBe(false);
    await authenticate(context, 'other');
    await page.goto('/attendant');
    await expect(page).toHaveURL(/\/login\?error=access$/);
    await context.clearCookies();
    await page.goto('/login');
    await page.getByLabel('Email address').fill(accounts.other.email);
    await page.getByLabel('Password', { exact: true }).fill(accounts.other.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Unable to sign in');
    await expect(page).toHaveURL(/\/login$/);
    await context.clearCookies();
    await context.addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + Buffer.from(JSON.stringify({ ...accounts.other.session, access_token: 'invalid.invalid.invalid' })).toString('base64url'), domain: '127.0.0.1', path: '/' }]);
    await page.goto('/manager/config');
    await expect(page).toHaveURL(/\/login/);
  } finally { setActive(true); }
});
