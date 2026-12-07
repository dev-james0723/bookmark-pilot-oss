import { defineConfig } from 'vitest/config';
export default defineConfig({ cacheDir: '.cache/vitest', resolve: { alias: { 'npm:zod@4': 'zod' } }, test: { include: ['tests/**/*.test.ts'], testTimeout: 30000 } });
