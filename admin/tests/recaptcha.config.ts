import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

const workspace = resolve(__dirname, '../..');

// Only these tests run; all browser writes/counters are intercepted. No global
// teardown, seed, account mutation or production request is performed.
export default defineConfig({
  testDir: './e2e', testMatch: 'recaptcha.spec.ts',
  outputDir: '../../tmp/recaptcha-browser',
  timeout: 60_000, expect: { timeout: 15_000 }, workers: 1,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], channel: 'chrome', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'node dist/main.js', cwd: resolve(workspace, 'api'), url: 'http://localhost:4000/health', reuseExistingServer: true },
    { command: 'node node_modules/next/dist/bin/next start --port 3000', cwd: resolve(workspace, 'frontend'), url: 'http://localhost:3000', reuseExistingServer: true,
      env: { API_BASE_URL: 'http://localhost:4000' } },
    { command: 'node node_modules/next/dist/bin/next start --port 3001', cwd: resolve(workspace, 'admin'), url: 'http://localhost:3001/admin/login', reuseExistingServer: true }
  ]
});
