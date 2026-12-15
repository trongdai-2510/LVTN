import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', testMatch: ['bannerpicker.spec.ts', 'websiteManagement.spec.ts'], workers: 1,
  timeout: 60000, expect: { timeout: 15000 }, reporter: 'list',
  outputDir: '../tmp/qa-artifacts/website-pages',
  use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://localhost:3001', screenshot: 'only-on-failure' },
  webServer: { command: 'npm.cmd run dev:qa', url: 'http://localhost:3001/admin/login', reuseExistingServer: true, timeout: 120000 }
});
