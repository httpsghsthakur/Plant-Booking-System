import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  webServer: process.env.APP_URL
    ? undefined
    : {
        command: 'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5286 --strictPort',
        url: 'http://127.0.0.1:5286',
        timeout: 120000,
        reuseExistingServer: true,
      },
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: process.env.APP_URL ?? 'http://127.0.0.1:5286',
    channel: process.env.CHROME_CHANNEL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 5'] },
    },
  ],
});
