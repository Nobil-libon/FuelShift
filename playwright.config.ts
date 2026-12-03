import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/offline',
  use: { baseURL: 'http://127.0.0.1:3000', browserName: 'chromium', channel: 'msedge' },
  webServer: {
    command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1',
    url: 'http://127.0.0.1:3000/login', reuseExistingServer: false,
    env: { NEXT_PUBLIC_SUPABASE_URL: '', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '', NEXT_TELEMETRY_DISABLED: '1' },
  },
});
