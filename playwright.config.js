import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  timeout: 35_000,
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:4183/headsdown/',
    browserName: 'chromium',
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    // The headless shell can emit null-only orientation readings; use full Chromium.
    launchOptions: {
      channel: 'chromium',
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node tests/browser/serve.mjs',
    url: 'http://127.0.0.1:4183/headsdown/',
    reuseExistingServer: false,
    timeout: 10_000,
  },
});
