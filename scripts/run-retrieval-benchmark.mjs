import fs from 'node:fs/promises';

const cases = JSON.parse(await fs.readFile(
  new URL('../benchmarks/library-retrieval-v2.json', import.meta.url),
  'utf8',
));

if (cases.length < 20 || cases.filter(row => row.language === 'zh-Hant-yue').length < 10) {
  throw new Error('benchmark-coverage-invalid');
}

const ownerEndpoint = process.env.BOOKMARK_PILOT_BENCHMARK_URL;
const ownerKey = process.env.OWNER_API_KEY;
const supabaseUrl = process.env.SUPABASE_URL;
const syncSecret = process.env.SUPABASE_SYNC_SECRET;

const endpoint = ownerEndpoint
  || (supabaseUrl ? supabaseUrl.replace(/\/$/, '') + '/functions/v1/bookmark-pilot-embed' : '');

const mode = ownerEndpoint && ownerKey
  ? 'owner-api'
  : endpoint && syncSecret
    ? 'edge-function'
    : '';

if (!mode) {
  console.log(JSON.stringify({
    status: 'fixture-valid',
    queries: cases.length,
    cantonese_traditional_chinese: cases.filter(row => row.language === 'zh-Hant-yue').length,
    execution: 'validation_unavailable',
    reason: 'Configure BOOKMARK_PILOT_BENCHMARK_URL + OWNER_API_KEY, or SUPABASE_URL + SUPABASE_SYNC_SECRET.',
  }, null, 2));
  process.exit(2);
}

let hits = 0;
const results = [];

for (const entry of cases) {
  const headers = { 'Content-Type': 'application/json' };
  if (mode === 'owner-api') {
    headers.Authorization = `Bearer ${ownerKey}`;
  } else {
    headers['x-bookmark-sync-secret'] = syncSecret;
  }

  const body = mode === 'edge-function'
    ? { action: 'search', query: entry.query, limit: 5 }
    : { query: entry.query, limit: 5 };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) throw new Error(`benchmark-request-${response.status}`);

  const payload = await response.json();
  const ids = (payload.evidence || []).slice(0, 5).map(row => row.bookmark_id);
  const hit = entry.expected_bookmark_ids.some(id => ids.includes(id));
  if (hit) hits++;
  results.push({ query: entry.query, language: entry.language, hit, ids });
}

const rate = hits / cases.length;
console.log(JSON.stringify({
  status: rate >= .85 ? 'pass' : 'fail',
  mode,
  hits,
  total: cases.length,
  hit_rate: rate,
  target: .85,
  results,
}, null, 2));

process.exit(rate >= .85 ? 0 : 1);
