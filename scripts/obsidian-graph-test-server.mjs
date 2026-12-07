// Isolated UI fixture; no production authentication override or network API.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root = process.cwd();
const server = await createServer({
  configFile:false, root:resolve(root,'tests/browser/obsidian-graph-fixture'),
  resolve:{alias:{'next/link':resolve(root,'tests/browser/agent-x-fixture/link.tsx'),'next/script':resolve(root,'tests/browser/obsidian-graph-fixture/script.tsx')}},
  plugins:[react()], server:{host:'127.0.0.1',port:4337,strictPort:true,fs:{allow:[root]}},
});
await server.listen();
process.on('SIGINT',()=>void server.close().then(()=>process.exit()));
process.on('SIGTERM',()=>void server.close().then(()=>process.exit()));
