import { defineConfig, devices } from '@playwright/test';
const baseURL = 'http://127.0.0.1:' + (process.env.COLLECTION_UI_TEST_PORT || 4398);
export default defineConfig({
  testDir: '.', testMatch: 'collections-ui.spec.ts', workers: 1, timeout: 30000,
  outputDir: 'test-results/collections-ui',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'collections-desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 1000 } } },
    { name: 'collections-mobile', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
  ],
  webServer: {
    command: 'node tests/collections-ui-fixture/server.mjs', cwd: process.cwd(),
    url: baseURL, reuseExistingServer: false, timeout: 30000,
  },
});
