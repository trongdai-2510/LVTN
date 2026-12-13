import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
const productionSite = process.env.PUBLIC_TOOLS_BASE_URL;
export default defineConfig({
  testDir: './e2e',
  testMatch: ['publicToolsInterface.spec.ts'],
  outputDir: '../tmp/qa-artifacts/public-tools',
  timeout: 60000,
  expect: { timeout: 15000 },
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chrome',
    baseURL: productionSite ?? 'http://localhost:3000',
    locale: 'vi-VN',
    screenshot: 'only-on-failure',
  },
  webServer: productionSite
    ? undefined
    : {
        command:
          process.platform === 'win32'
            ? 'npm.cmd run dev:qa'
            : 'npm run dev:qa',
        cwd: path.resolve(__dirname, '../../frontend'),
        url: 'http://localhost:3000/san-pham/so-sanh',
        reuseExistingServer: true,
        timeout: 120000,
      },
});
