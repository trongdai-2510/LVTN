import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['dashboardInterface.spec.ts', 'reportInterface.spec.ts', 'niaInterface.spec.ts', 'loginlayout.spec.ts', 'productRevisionInterface.spec.ts', 'mediaInterface.spec.ts'],
  outputDir: '../tmp/qa-artifacts/interface',
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chrome',
    baseURL: 'http://localhost:3001',
    screenshot: 'only-on-failure'
  },
  webServer: {
    command: process.platform === 'win32' ? 'npm.cmd run dev:qa' : 'npm run dev:qa',
    url: 'http://localhost:3001/admin/login',
    reuseExistingServer: true,
    timeout: 120_000
  }
});
