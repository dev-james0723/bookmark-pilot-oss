// Isolated UI test host. API calls are intercepted by Playwright; never uses owner credentials.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root = process.cwd();
const server = await createServer({
  configFile: false, root: resolve(root, 'tests/collections-ui-fixture'), publicDir: resolve(root, 'public'),
  cacheDir: resolve(root, '.cache/collections-ui-vite'),
  resolve: { alias: { 'next/link': resolve(root, 'tests/collections-ui-fixture/link.tsx') } },
  plugins: [react()],
  server: { host: '127.0.0.1', port: Number(process.env.COLLECTION_UI_TEST_PORT || 4398), strictPort: true, fs: { allow: [root] } },
});
await server.listen();
process.on('SIGINT', () => void server.close().then(() => process.exit()));
process.on('SIGTERM', () => void server.close().then(() => process.exit()));
