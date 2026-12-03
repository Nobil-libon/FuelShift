import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/navigation',
  testMatch: ['navigation.spec.ts', 'workflow.spec.ts', 'security.spec.ts'],
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:3100',
    browserName: 'chromium', channel: 'msedge',
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node --import ./tests/performance/local-backend.mjs node_modules/next/dist/bin/next start tmp/navigation-app --hostname 127.0.0.1 --port 3100',
    cwd: '../..',
    url: 'http://127.0.0.1:3100/login',
    reuseExistingServer: false,
    env: { FUELSHIFT_LOCAL_PERFORMANCE: '1', NEXT_TELEMETRY_DISABLED: '1' },
  },
});
