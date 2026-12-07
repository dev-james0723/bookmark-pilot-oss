// Local-only UI fixture server. No app auth, worker, cloud API, or paid calls.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const root = process.cwd();
const fixtureDir = mkdtempSync(join(tmpdir(), 'bookmark-watch-value-'));
const video = join(fixtureDir, 'fixture.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x314866:s=160x90:r=1', '-t', '720', '-c:v', 'libvpx', '-an', video]);
const bytes = readFileSync(video);
const server = await createServer({
  configFile: false,
  root: resolve(root, 'tests/browser/watch-value-fixture'),
  resolve: { alias: { 'next/link': resolve(root, 'tests/browser/agent-x-fixture/link.tsx'), 'next/navigation': resolve(root, 'tests/browser/agent-x-fixture/navigation.ts') } },
  plugins: [react(), { name: 'local-video-fixture', configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url?.startsWith('/api/video/stream/') || req.url === '/fixture.webm') {
        res.setHeader('Content-Type', 'video/webm');
        res.setHeader('Accept-Ranges', 'bytes');
        const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
        if (range) {
          const start = Number(range[1]), end = range[2] ? Number(range[2]) : bytes.length - 1;
          res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${bytes.length}`);
          res.end(bytes.subarray(start, end + 1));
        } else res.end(bytes);
        return;
      }
      if (req.url?.startsWith('/api/video/thumbnail/')) {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#314866"/><text x="40" y="190" fill="white" font-size="32">Local video fixture</text></svg>');
        return;
      }
      next();
    });
  } }],
  server: { host: '127.0.0.1', port: Number(process.env.WATCH_VALUE_TEST_PORT||4319), strictPort: true, fs: { allow: [root] } },
});
await server.listen();
const cleanup = async () => { await server.close(); rmSync(fixtureDir, { recursive: true, force: true }); process.exit(); };
process.on('SIGINT', cleanup); process.on('SIGTERM', cleanup);
