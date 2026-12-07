import { defineConfig,devices } from '@playwright/test';
const baseURL='http://127.0.0.1:'+(process.env.AGENT_X_TEST_PORT||4327);
export default defineConfig({testDir:'.',testMatch:'agent-x.spec.ts',fullyParallel:false,workers:1,timeout:45000,
  outputDir:'test-results/agent-x',use:{baseURL,trace:'retain-on-failure'},
  projects:[{name:'desktop-chromium',use:{browserName:'chromium',viewport:{width:1440,height:1000}}},
    {name:'mobile-chromium',use:{...devices['iPhone 13'],defaultBrowserType:'chromium'}},
    {name:'mobile-webkit',use:{...devices['iPhone 13'],browserName:'webkit'}}],
  webServer:{command:'node scripts/agent-x-test-server.mjs',cwd:process.cwd(),url:baseURL,reuseExistingServer:false,timeout:60000},
});
