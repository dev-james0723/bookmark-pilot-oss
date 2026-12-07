import { defineConfig } from '@playwright/test';
const baseURL='http://127.0.0.1:'+(process.env.WATCH_VALUE_TEST_PORT||4319);
export default defineConfig({
  testDir: '.', testMatch: 'watch-value.spec.ts', fullyParallel: false, workers: 1,
  outputDir: 'test-results/watch-value', timeout: 30000, use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure' },
  webServer: { command: 'node scripts/watch-value-test-server.mjs', cwd: process.cwd(), url: baseURL, reuseExistingServer: false },
});
