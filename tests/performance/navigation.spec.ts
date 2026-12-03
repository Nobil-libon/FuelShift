import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// Real Auth/PostgREST on the disposable local stack. No production credentials.
const accounts = JSON.parse(readFileSync('tmp/navigation-accounts.json', 'utf8'));
const backendLog = () => existsSync('tmp/navigation-backend.jsonl')
  ? readFileSync('tmp/navigation-backend.jsonl', 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  : [];
const shiftId: string = JSON.parse(readFileSync('tmp/navigation-fixture.json', 'utf8')).shiftId;
const transitions = [
  { role: 'attendant', from: '/attendant/history', to: '/attendant', name: 'Dashboard', heading: 'Welcome, Navigation attendant' },
  { role: 'attendant', from: '/attendant', to: '/attendant/open', name: 'Open Shift', heading: 'Open Shift' },
  { role: 'attendant', from: '/attendant/open', to: '/attendant/shift', name: 'Current Shift', heading: 'Current Shift Workspace' },
  { role: 'attendant', from: '/attendant/shift', to: '/attendant/history', name: 'History', heading: 'My Shift History' },
  { role: 'manager', from: '/manager/history', to: '/manager', name: 'Dashboard', heading: 'Station Operations — Navigation manager' },
  { role: 'manager', from: '/manager', to: '/manager/reviews', name: 'Review Queue', heading: 'Pending Review Queue' },
  { role: 'manager', from: '/manager/reviews', to: `/manager/reviews/${shiftId}`, name: '', heading: 'Shift Review & Audit' },
  { role: 'manager', from: '/manager', to: '/manager/config', name: 'Configuration', heading: 'Station Configuration' },
  { role: 'manager', from: '/manager', to: '/manager/history', name: 'Shift History', heading: 'Station Shift History' },
  { role: 'manager', from: '/manager', to: '/manager/audit', name: 'Audit Log', heading: 'Station Audit Trail' },
  { role: 'attendant', from: '/attendant/history', to: `/attendant/history/${shiftId}`, name: '', heading: /Shift #/ },
] as const;

test('measure real authenticated navigation with controlled backend latency', async ({ browser }) => {
  test.setTimeout(180_000);
  const results = [];
  const errors: string[] = [];
  for (let sample = 0; sample < 3; sample++) {
    for (const transition of transitions) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addCookies([{
        name: 'sb-127-auth-token',
        value: 'base64-' + Buffer.from(JSON.stringify(accounts[transition.role].session)).toString('base64url'),
        domain: '127.0.0.1', path: '/', sameSite: 'Lax',
      }]);
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await page.goto(transition.from);
      await expect(page.locator('h1')).toBeVisible();
      const link = transition.name ? page.getByRole('navigation').getByRole('link', { name: transition.name, exact: true }) : page.locator(`a[href="${transition.to}"]`).first();
      // Offscreen detail links only begin prefetching when they enter the viewport.
      // Settle that work before timing the click, just as for the navigation links.
      await link.scrollIntoViewIfNeeded();
      await page.waitForLoadState('networkidle');
      const beforeRequests = backendLog().length;
      const requests: { path: string; type: string }[] = [];
      page.on('request', request => requests.push({ path: new URL(request.url()).pathname, type: request.resourceType() }));
      await page.evaluate(({ targetPath, readyText }) => {
        (window as unknown as { auditDocument: string }).auditDocument = 'preserved';
        const state = { started: 0, loadingAt: null as number | null, finishedAt: null as number | null, contentAt: null as number | null };
        (window as unknown as { auditTiming: typeof state }).auditTiming = state;
        document.addEventListener('click', () => { state.started = performance.now(); }, { once: true, capture: true });
        const observer = new MutationObserver(() => {
          if (!state.started) return;
          const visible = [...document.querySelectorAll('[role="status"]')].some(el => el.textContent?.includes('Loading workspace') && el.getClientRects().length > 0);
          if (visible && state.loadingAt === null) state.loadingAt = performance.now();
          if (!visible && state.loadingAt !== null && state.finishedAt === null) state.finishedAt = performance.now();
          const ready = location.pathname === targetPath && [...document.querySelectorAll('h1,h3')].some(el => el.getClientRects().length > 0 && (readyText === 'Shift #' ? el.textContent?.startsWith(readyText) : el.textContent === readyText));
          if (ready && state.contentAt === null) state.contentAt = performance.now();
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      }, { targetPath: transition.to, readyText: transition.to.includes('/reviews/') ? 'Shift Audit Timeline' : typeof transition.heading === 'string' ? transition.heading : 'Shift #' });
      await link.click();
      await expect(page).toHaveURL(`http://127.0.0.1:3100${transition.to}`);
      await expect(page.getByRole('heading', { name: transition.heading, level: 1 })).toBeVisible();
      // Review page heading can stream before its data. Measure completed financial content too.
      if (transition.to.includes('/reviews/')) await expect(page.getByRole('heading', { name: 'Shift Audit Timeline' })).toBeVisible();
      await page.waitForFunction(() => (window as unknown as { auditTiming: { contentAt: number | null } }).auditTiming.contentAt !== null);
      const timing = await page.evaluate(() => {
        const state = (window as unknown as { auditTiming: { started: number; loadingAt: number | null; finishedAt: number | null; contentAt: number } }).auditTiming;
        return { contentMs: state.contentAt - state.started, feedbackMs: state.loadingAt === null ? null : state.loadingAt - state.started, skeletonMs: state.loadingAt === null || state.finishedAt === null ? null : state.finishedAt - state.loadingAt };
      });
      if (process.env.FUELSHIFT_AUDIT_PHASE !== 'before') {
        expect(timing.feedbackMs).not.toBeNull();
        expect(timing.feedbackMs!).toBeLessThan(500);
        expect(timing.feedbackMs!).toBeLessThan(timing.contentMs);
      }
      expect(await page.evaluate(() => (window as unknown as { auditDocument: string }).auditDocument)).toBe('preserved');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.waitForLoadState('networkidle');
      results.push({ sample, from: transition.from, to: transition.to, ...timing, requests, backend: backendLog().slice(beforeRequests) });
      await context.close();
    }
  }
  const phase = process.env.FUELSHIFT_AUDIT_PHASE === 'before' ? 'before' : 'after';
  writeFileSync(`tmp/navigation-${phase}.json`, JSON.stringify({ backendDelayMs: 150, results, errors }, null, 2));
  expect(errors).toEqual([]);
});

test('login, direct routes, refresh, history traversal and role isolation', async ({ page, context }) => {
  const loginSamples: number[] = [];
  for (let sample = 0; sample < 3; sample++) {
    await context.clearCookies();
    await page.goto('/login');
    await page.getByLabel('Email address').fill(accounts.attendant.email);
    await page.getByLabel('Password', { exact: true }).fill(accounts.attendant.password);
    await page.evaluate(() => {
      const state = { start: 0, content: 0 };
      (window as unknown as { loginTiming: typeof state }).loginTiming = state;
      document.addEventListener('click', () => { state.start = performance.now(); }, { once: true, capture: true });
      new MutationObserver(() => {
        if (state.start && !state.content && [...document.querySelectorAll('h1')].some(el => el.textContent === 'Welcome, Navigation attendant' && el.getClientRects().length > 0)) state.content = performance.now();
      }).observe(document.body, { childList: true, subtree: true, attributes: true });
    });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Navigation attendant' })).toBeVisible();
    loginSamples.push(await page.evaluate(() => {
      const timing = (window as unknown as { loginTiming: { content: number; start: number } }).loginTiming;
      return timing.content - timing.start;
    }));
  }
  await page.getByRole('navigation').getByRole('link', { name: 'History', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My Shift History' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Welcome, Navigation attendant' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'My Shift History' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My Shift History' })).toBeVisible();
  for (const route of ['/manager', '/manager/reviews', `/manager/reviews/${shiftId}`, '/manager/config', '/manager/history', '/manager/audit']) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/unauthorized$/);
    await expect(page.getByRole('navigation')).toHaveCount(0);
  }
  await context.clearCookies();
  await context.addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(accounts.manager.session)).toString('base64url'), domain: '127.0.0.1', path: '/', sameSite: 'Lax' }]);
  for (const route of ['/attendant', '/attendant/open', '/attendant/shift', '/attendant/history', `/attendant/history/${shiftId}`]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/unauthorized$/);
  }
  await context.clearCookies();
  for (const route of transitions.map(t => t.to)) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/login$/);
  }
  writeFileSync(`tmp/navigation-login-${process.env.FUELSHIFT_AUDIT_PHASE === 'before' ? 'before' : 'after'}.json`, JSON.stringify({ loginSamples, loginMs: [...loginSamples].sort((a,b) => a-b)[1] }));
});
