import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { Script } from 'node:vm';

const require = createRequire(import.meta.url);
const root = resolve('integrations/obsidian-bookmark-pilot');
const mainBeforeImport = readFileSync(resolve(root, 'main.js'), 'utf8');
type Inputs = { sources: Array<[string, string]>; manifestSource: string; builderSource: string };
type Bundle = { buildId: string; output: string };
const builder = require(resolve(root, 'build.cjs')) as {
  readBuildInputs(): Inputs;
  renderBundle(inputs: Inputs): Bundle;
  buildBundle(): Bundle;
};
const { createBridge } = require(resolve(root, 'bridge.cjs'));

class StubPlugin {
  app = { workspace: { on: () => ({}) } };
  async loadData() { return {}; }
  registerEvent() {}
  addCommand() {}
  registerObsidianProtocolHandler() {}
  addSettingTab() {}
}
class StubObsidianClass {}
type LoadedPlugin = {
  runtime: { buildId: string | null; loadedAt: number };
  onload(): Promise<void>;
  onunload(): Promise<void>;
};
function loadPlugin(bundle: Bundle, clock: () => number) {
  const loadedModule = { exports: {} };
  class ClockDate extends Date { static now() { return clock(); } }
  const obsidian = {
    Plugin: StubPlugin, PluginSettingTab: StubObsidianClass, Setting: StubObsidianClass,
    Notice: StubObsidianClass, Modal: StubObsidianClass, FileSystemAdapter: StubObsidianClass,
    TFile: StubObsidianClass,
  };
  new Script(bundle.output, { filename: 'in-memory-bookmark-pilot-main.js' }).runInNewContext({
    module: loadedModule,
    require: (name: string) => {
      if (name === 'obsidian') return obsidian;
      if (name.startsWith('node:')) return require(name);
      throw Error('Unexpected external module: ' + name);
    },
    document: {}, Date: ClockDate, process, Buffer, URL, console,
    setTimeout, clearTimeout, setInterval, clearInterval,
  });
  return loadedModule.exports as new () => LoadedPlugin;
}

async function startTestBridge(runtime?: Record<string, unknown>) {
  const reserve = createServer();
  await new Promise<void>(done => reserve.listen(0, '127.0.0.1', done));
  const address = reserve.address();
  if (!address || typeof address === 'string') throw Error('No test port');
  const port = address.port;
  await new Promise<void>(done => reserve.close(() => done()));
  let time = 1000;
  const origin = 'https://runtime-fixture.example', token = 'T'.repeat(32), workspace = 'a'.repeat(64);
  const info = vi.fn(async () => ({ privateFixture: 'not-public-status' }));
  const app = createBridge({
    vault: {}, cache: {}, data: {
      origin, workspace, syncAllowed: false,
      pairing: { hash: createHash('sha256').update(token).digest('hex'), expires: 1000000 },
    },
    save: async () => {}, info, runtime, port, now: () => time,
    nativeView: {
      readiness: () => ({ active: false, phase: 'idle', reason: 'not-shared' }),
      status: () => ({ available: true, active: false, phase: 'idle' }),
    },
  });
  await app.listen();
  return {
    app, info,
    setTime: (value: number) => { time = value; },
    request: (path: string, authenticated = false, from = origin) => fetch('http://127.0.0.1:' + port + path, {
      headers: { Origin: from, ...(authenticated ? { Authorization: 'Bearer ' + token, 'X-BP-Workspace': workspace } : {}) },
    }),
  };
}

describe('native bridge loaded runtime identity', () => {
  it('builds deterministically from finite source inputs without writing or hashing main.js', () => {
    const inputs = builder.readBuildInputs();
    const first = builder.renderBundle(inputs), second = builder.renderBundle(inputs);
    expect(first).toEqual(second);
    expect(first.buildId).toMatch(/^[a-f0-9]{64}$/);
    expect(inputs.sources.map(([name]) => name)).not.toContain('main.js');
    expect(inputs.sources.map(([name]) => name)).not.toContain('build-info.cjs');
    expect(readFileSync(resolve(root, 'main.js'), 'utf8')).toBe(mainBeforeImport);
  });

  it.each(['module', 'manifest', 'builder'])('changes the fingerprint when the %s source changes', change => {
    const inputs = builder.readBuildInputs(), before = builder.renderBundle(inputs);
    const changed: Inputs = {
      sources: inputs.sources.map(([name, source]) => [name, source]),
      manifestSource: inputs.manifestSource, builderSource: inputs.builderSource,
    };
    if (change === 'module') changed.sources[0][1] += '\n// distinct source fixture';
    if (change === 'manifest') changed.manifestSource += '\n';
    if (change === 'builder') changed.builderSource += '\n// distinct builder fixture';
    const after = builder.renderBundle(changed);
    expect(after.buildId).not.toBe(before.buildId);
    expect(builder.renderBundle(inputs)).toEqual(before);
  });

  it('captures the bundled identity and load time in each plugin instance instead of following a later build', async () => {
    const inputs = builder.readBuildInputs(), bundle = builder.renderBundle(inputs);
    let now = 12345;
    const Plugin = loadPlugin(bundle, () => now);
    const older = new Plugin();
    await older.onload();
    try {
      expect(older.runtime).toEqual({ buildId: bundle.buildId, loadedAt: 12345 });
      expect(Object.isFrozen(older.runtime)).toBe(true);
      const newerBuild = builder.renderBundle({
        ...inputs, sources: inputs.sources.map(([name, source]) =>
          [name, name === 'native-view.cjs' ? source + '\n// next native build fixture' : source]),
      });
      expect(newerBuild.buildId).not.toBe(bundle.buildId);
      now = 67890;
      const NewPlugin = loadPlugin(newerBuild, () => now), newer = new NewPlugin();
      await newer.onload();
      try {
        expect(newer.runtime).toEqual({ buildId: newerBuild.buildId, loadedAt: 67890 });
        expect(older.runtime).toEqual({ buildId: bundle.buildId, loadedAt: 12345 });
      } finally { await newer.onunload(); }
    } finally { await older.onunload(); }
  });

  it('keeps protocol v1 and exposes only the captured identity on public status', async () => {
    const runtime = { buildId: 'a'.repeat(64), loadedAt: 12345, extra: 'private-fixture' };
    const f = await startTestBridge(runtime);
    try {
      const first = await (await f.request('/status')).json();
      expect(first).toEqual({
        version: 1, ready: true, runtime: { buildId: 'a'.repeat(64), loadedAt: 12345 },
        nativeShare: { active: false, phase: 'idle', reason: 'not-shared' },
      });
      runtime.buildId = 'b'.repeat(64); runtime.loadedAt = 67890; f.setTime(5000);
      expect((await (await f.request('/status')).json()).runtime).toEqual(first.runtime);
      expect(f.info).not.toHaveBeenCalled();
      const denied = await f.request('/status', false, 'https://unapproved.example');
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: 'origin-denied' });
    } finally { await f.app.close(); }
  });

  it('reports an unknown build for legacy callers and keeps a stable instance timestamp', async () => {
    const f = await startTestBridge();
    try {
      expect((await (await f.request('/status')).json()).runtime).toEqual({ buildId: null, loadedAt: 1000 });
      f.setTime(2000);
      expect((await (await f.request('/status')).json()).runtime).toEqual({ buildId: null, loadedAt: 1000 });
    } finally { await f.app.close(); }
  });

  it('keeps native-view status authenticated while exposing the same runtime after authorization', async () => {
    const runtime = { buildId: 'c'.repeat(64), loadedAt: 12345 };
    const f = await startTestBridge(runtime);
    try {
      const denied = await f.request('/native-view/status');
      expect(denied.status).toBe(401);
      expect(await denied.json()).toEqual({ error: 'not-paired' });
      const allowed = await f.request('/native-view/status', true);
      expect(allowed.status).toBe(200);
      expect(await allowed.json()).toEqual({ available: true, active: false, phase: 'idle', runtime });
    } finally { await f.app.close(); }
  });
});
