import { runFullSync } from '../lib/sync';

async function main() {
  const result = await runFullSync({
    maxPages: 10,
    continueBootstrap: true,
  });
  console.log(JSON.stringify({ ok: true, ...result }));
}

main().catch(error => {
  console.error(JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.message : 'sync-failed',
  }));
  process.exitCode = 1;
});
