import { test, expect } from '@playwright/test';
test('login and protected routes fail closed without configuration; mobile layout fits', async ({ page, request }) => {
  const external: string[] = [];
  await page.route('**/*', async route => {
    if (new URL(route.request().url()).hostname !== '127.0.0.1') {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('not available yet');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'tmp/login-mobile.png', fullPage: true });
  for (const path of ['/', '/attendant', '/attendant/open', '/attendant/shift', '/attendant/history', '/attendant/history/11111111-1111-4111-8111-111111111111', '/manager', '/manager/reviews', '/manager/reviews/11111111-1111-4111-8111-111111111111', '/manager/config', '/manager/history', '/manager/audit']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toBe('/login');
    expect(response.headers()['cache-control']).toContain('no-store');
  }
  expect(external).toEqual([]);
});
