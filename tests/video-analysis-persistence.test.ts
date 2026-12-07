import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SIGNAL_KEYS, validateVideoMoments } from '../supabase/functions/bookmark-pilot-store/video-moments';

// Execute the real edge handler locally; only Deno/Supabase/auth transport are fixtures.
function localStore() {
  let handler: (request: Request) => Promise<Response>;
  let patch: Record<string, unknown> | null = null;
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { manual_classification: true }, error: null }),
    update: (value: Record<string, unknown>) => { patch = value; return query; },
  };
  const source = readFileSync('supabase/functions/bookmark-pilot-store/index.ts', 'utf8').replace(/^import .*;\n/gm, '');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const expectedHash = source.match(/const EXPECTED_HASH = "([a-f0-9]+)"/)![1];
  new Function('Deno', 'createClient', 'validateVideoMoments', 'crypto', js)(
    { env: { get: (name: string) => name === 'SUPABASE_SECRET_KEYS' ? '{"default":"fixture"}' : 'fixture' }, serve: (fn: typeof handler) => { handler = fn; } },
    () => ({ from: () => query }), validateVideoMoments,
    { subtle: { digest: async () => Buffer.from(expectedHash, 'hex') } },
  );
  return { save: (body: unknown) => handler(new Request('http://local.test', { method: 'POST', headers: { 'x-bookmark-sync-secret': 'fixture' }, body: JSON.stringify(body) })), patch: () => patch };
}
const moment = { timestamp: '00:10', title: 'Evidence', detail: 'Demonstration', start_seconds: 10, end_seconds: 30,
  watch_value: 92, why_watch: 'The main result is demonstrated.', rank: 1, thumbnail_path: 'test.jpg',
  score_signals: Object.fromEntries(SIGNAL_KEYS.map(key => [key, 60])) };

describe('save_video_analysis', () => {
  it('persists all version 4 fields through the actual action and retains thumbnail backfill fields', async () => {
    const store = localStore();
    expect((await store.save({ action: 'save_video_analysis', id: 'fixture', version: 4,
      analysis: { key_moments: [moment], duration_seconds: 100 } })).status).toBe(200);
    expect(store.patch()?.video_key_moments).toEqual([{ ...moment, watch_label: 'must_watch' }]);
    expect(store.patch()?.video_watch_version).toBe(4);
    expect((await store.save({ action: 'save_video_moments', id: 'fixture', moments: [{ ...moment, thumbnail_path: 'backfilled.jpg' }] })).status).toBe(200);
    expect((store.patch()?.video_key_moments as typeof moment[])[0].watch_value).toBe(92);
  });
  it('rejects invalid scores before any database update; accepts legacy moments', async () => {
    const store = localStore();
    expect((await store.save({ action: 'save_video_analysis', version: 4, analysis: { key_moments: [{ ...moment, watch_value: 101 }] } })).ok).toBe(false);
    expect(store.patch()).toBeNull();
    expect((await store.save({ action: 'save_video_analysis', version: 3, analysis: { key_moments: [{ timestamp: '0:10', title: 'Old' }] } })).ok).toBe(true);
  });
});

describe('Watch It structured schema', () => {
  it('validates score ranges, times, signals and version without executing the worker or making paid calls', () => {
    const exported = JSON.parse(execFileSync('python3', ['-c', 'import runpy,json; w=runpy.run_path("scripts/watch-it-worker.py"); print(json.dumps({"schema":w["SCHEMA"],"version":w["WATCH_ANALYSIS_VERSION"]}))'], { encoding: 'utf8' }));
    const require = createRequire(import.meta.url);
    const Ajv = require('ajv'); // Existing ESLint dependency; no package installation.
    const validate = new Ajv().compile(exported.schema.properties.key_moments.items);
    const { thumbnail_path: _thumbnail, ...modelMoment } = moment;
    expect(validate({ ...modelMoment, watch_label: 'must_watch' })).toBe(true);
    expect(validate({ ...modelMoment, watch_value: 101, watch_label: 'must_watch' })).toBe(false);
    expect(validate({ ...modelMoment, start_seconds: null, end_seconds: null, watch_label: 'must_watch' })).toBe(true);
    expect(exported.version).toBe(4);
  });

  it('keeps the OpenAI fallback bounded and normalizes Watch Value scores without a paid call', () => {
    const script = [
      'import runpy,json',
      'w=runpy.run_path("scripts/watch-it-worker.py")',
      'sample={"status":"complete","duration_seconds":10,"key_moments":[',
      '{"timestamp":"00:01","title":"A","start_seconds":1,"end_seconds":3,"watch_value":97,"watch_label":"must_watch","why_watch":"A","rank":1,"score_signals":{k:80 for k in w["SCORE_SIGNALS"]}},',
      '{"timestamp":"00:04","title":"B","start_seconds":4,"end_seconds":6,"watch_value":96,"watch_label":"must_watch","why_watch":"B","rank":2,"score_signals":{k:70 for k in w["SCORE_SIGNALS"]}}',
      ']}',
      'r=w["normalize_openai_result"](sample,10)',
      'print(json.dumps({"values":[m["watch_value"] for m in r["key_moments"]],"labels":[m["watch_label"] for m in r["key_moments"]],"ranks":[m["rank"] for m in r["key_moments"]],"max_frames":w["OPENAI_VIDEO_MAX_FRAMES"]}))'
    ].join('\n');
    const result = JSON.parse(execFileSync('python3', ['-c', script], { encoding: 'utf8' }));
    expect(result.values).toEqual([97, 89]);
    expect(result.labels).toEqual(['must_watch', 'high_value']);
    expect(result.ranks).toEqual([1, 2]);
    expect(result.max_frames).toBeLessThanOrEqual(40);
  });
});
