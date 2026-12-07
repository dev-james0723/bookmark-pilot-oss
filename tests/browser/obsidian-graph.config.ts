import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'.',testMatch:'obsidian-graph.spec.ts',workers:1,outputDir:'test-results/obsidian-graph',
  use:{baseURL:'http://127.0.0.1:4337',browserName:'chromium',channel:'chromium',trace:'retain-on-failure'},
  webServer:{cwd:process.cwd(),command:'node scripts/obsidian-graph-test-server.mjs',url:'http://127.0.0.1:4337',reuseExistingServer:false},
});
