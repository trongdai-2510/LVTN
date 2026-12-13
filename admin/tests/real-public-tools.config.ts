import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['realPublicTools.spec.ts'],
  outputDir: '../tmp/qa-artifacts/real-public-tools',
  timeout: 90000,
  expect: { timeout: 20000 },
  workers: 1,
  reporter: 'list',
  projects: [
    {
      name: 'firefox-laptop',
      use: {
        browserName: 'firefox',
        viewport: { width: 1366, height: 768 },
      },
    },
    {
      name: 'desktop',
      use: { channel: 'chrome', viewport: { width: 1920, height: 1080 } },
    },
    {
      name: 'laptop',
      use: { channel: 'chrome', viewport: { width: 1366, height: 768 } },
    },
    {
      name: 'tablet',
      use: {
        channel: 'chrome',
        viewport: { width: 820, height: 1180 },
        hasTouch: true,
      },
    },
    {
      name: 'phone',
      use: {
        channel: 'chrome',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'compact-phone',
      use: {
        channel: 'chrome',
        viewport: { width: 320, height: 740 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  use: {
    baseURL: process.env.REAL_PUBLIC_TOOLS_BASE_URL ?? 'http://localhost:3100',
    locale: 'vi-VN',
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
