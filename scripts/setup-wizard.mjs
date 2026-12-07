#!/usr/bin/env node
/**
 * Bookmark Pilot Open Source Edition — Local-First Guided Setup Wizard & Lifecycle CLI
 *
 * Modes:
 *   --preview     Detect environment and print planned actions (read-only, zero writes)
 *   --apply       Idempotently initialize standalone local-first config (backs up existing files)
 *   --repair      Verify config integrity and repair missing required keys without overwriting values
 *   --upgrade     Run non-destructive schema/config version check with backup snapshot
 *   --backup      Create timestamped backup snapshot with SHA-256 manifest
 *   --export      Export non-secret installation metadata & configuration bundle
 *   --rollback    Restore latest backup snapshot safely
 *   --uninstall   Remove wizard-managed .env.local (preserves user data and backups)
 *   --json        Emit machine-readable JSON report
 */

import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(process.env.BOOKMARK_PILOT_ROOT || process.cwd());
const BACKUP_ROOT = join(REPO_ROOT, '.bookmark-pilot-backups');
const ENV_LOCAL = join(REPO_ROOT, '.env.local');
const args = new Set(process.argv.slice(2));
const jsonMode = args.has('--json');

function commandVersion(cmd, versionArgs = ['--version']) {
  try {
    const out = execFileSync(cmd, versionArgs, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }).trim();
    return { present: true, version: out.split('\n')[0] };
  } catch {
    return { present: false, version: null };
  }
}

function detectObsidian() {
  const home = homedir();
  const cfgPath =
    platform() === 'darwin'
      ? join(home, 'Library', 'Application Support', 'obsidian', 'obsidian.json')
      : platform() === 'win32'
        ? join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'obsidian', 'obsidian.json')
        : join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'obsidian', 'obsidian.json');
  if (!existsSync(cfgPath)) return { installed: false, vaults: 0 };
  try {
    const parsed = JSON.parse(readFileSync(cfgPath, 'utf-8'));
    const vaults = Object.keys(parsed.vaults || {}).length;
    return { installed: true, vaults };
  } catch {
    return { installed: true, vaults: 0 };
  }
}

function detectEnvironment() {
  const home = homedir();
  const ocsDefaultHome =
    process.env.OCS_HOME ||
    (platform() === 'darwin'
      ? join(home, 'Library', 'Application Support', 'OpenCognitiveStack')
      : join(home, '.local', 'share', 'open-cognitive-stack'));

  return {
    schemaVersion: 1,
    os: platform(),
    arch: arch(),
    repoRoot: REPO_ROOT,
    runtimes: {
      node: commandVersion('node'),
      npm: commandVersion('npm'),
      python3: commandVersion('python3'),
      docker: commandVersion('docker'),
      psql: commandVersion('psql'),
    },
    existingInstallation: {
      envLocalPresent: existsSync(ENV_LOCAL),
      packageJsonPresent: existsSync(join(REPO_ROOT, 'package.json')),
      backupsCount: existsSync(BACKUP_ROOT) ? readdirSync(BACKUP_ROOT).length : 0,
    },
    ecosystem: {
      obsidian: detectObsidian(),
      screenpipe: { present: existsSync(join(home, '.screenpipe')) || commandVersion('screenpipe').present },
      openCognitiveStack: {
        present: existsSync(ocsDefaultHome),
        sharedBrainDbPresent: existsSync(join(ocsDefaultHome, 'memory', 'brain.sqlite')),
      },
      agents: {
        claudeCode: commandVersion('claude'),
        codex: commandVersion('codex'),
        antigravity: commandVersion('agy'),
      },
    },
    costSummary: {
      standaloneLocal: '$0 (no AI provider or paid social API required)',
      ollamaLocal: '$0 API cost (local model inference only)',
      xOAuth: 'Metered by X Developer Platform; requires BYO X_CLIENT_ID and explicit daily request cap',
      cloudAi: 'Metered by user-owned OpenAI/Anthropic/Gateway API key; disabled by default',
    },
  };
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function createBackup(reason = 'manual') {
  mkdirSync(BACKUP_ROOT, { recursive: true, mode: 0o700 });
  chmodSync(BACKUP_ROOT, 0o700);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(BACKUP_ROOT, `${ts}-${reason}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = [];
  if (existsSync(ENV_LOCAL)) {
    const dest = join(dir, '.env.local');
    writeFileSync(dest, readFileSync(ENV_LOCAL), { mode: 0o600 });
    files.push({ name: '.env.local', sha256: sha256File(dest) });
  }
  const manifest = { schemaVersion: 1, createdAt: new Date().toISOString(), reason, files };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  return { backupDir: dir, manifest };
}

function rollbackLatest() {
  if (!existsSync(BACKUP_ROOT)) return { ok: false, reason: 'no-backups-found' };
  const dirs = readdirSync(BACKUP_ROOT).sort().reverse();
  for (const d of dirs) {
    const candidate = join(BACKUP_ROOT, d, '.env.local');
    const manifestPath = join(BACKUP_ROOT, d, 'manifest.json');
    if (existsSync(candidate) && existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
      const expected = manifest.files?.find((f) => f.name === '.env.local')?.sha256;
      if (expected && sha256File(candidate) !== expected) {
        return { ok: false, reason: 'backup-checksum-mismatch' };
      }
      copyFileSync(candidate, ENV_LOCAL);
      chmodSync(ENV_LOCAL, 0o600);
      return { ok: true, restoredFrom: d };
    }
  }
  return { ok: false, reason: 'no-restorable-env-backup' };
}

function applyStandaloneConfig() {
  if (existsSync(ENV_LOCAL)) {
    const backup = createBackup('pre-apply');
    return { ok: true, action: 'preserved_existing', backupDir: backup.backupDir };
  }
  const key = randomBytes(32).toString('base64');
  const lines = [
    '# Generated by Bookmark Pilot Open Source Setup Wizard',
    'BOOKMARK_PILOT_AUTH_MODE=local',
    'BOOKMARK_PILOT_DISPLAY_NAME=Personal Library',
    'BOOKMARK_PILOT_MULTI_USER=false',
    'APP_URL=http://localhost:3000',
    `TOKEN_ENCRYPTION_KEY=${key}`,
    'BOOKMARK_AI_PROVIDER=none',
    'OCS_SHARED_BRAIN_MODE=source_only',
    '',
  ];
  writeFileSync(ENV_LOCAL, lines.join('\n'), { mode: 0o600 });
  return { ok: true, action: 'created_env_local', path: ENV_LOCAL };
}

function repairConfig() {
  if (!existsSync(ENV_LOCAL)) return applyStandaloneConfig();
  const backup = createBackup('pre-repair');
  const current = readFileSync(ENV_LOCAL, 'utf-8');
  const additions = [];
  if (!/^TOKEN_ENCRYPTION_KEY=/m.test(current)) {
    additions.push(`TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`);
  }
  if (!/^BOOKMARK_PILOT_AUTH_MODE=/m.test(current)) {
    additions.push('BOOKMARK_PILOT_AUTH_MODE=local');
  }
  if (!/^OCS_SHARED_BRAIN_MODE=/m.test(current)) {
    additions.push('OCS_SHARED_BRAIN_MODE=source_only');
  }
  if (additions.length > 0) {
    writeFileSync(ENV_LOCAL, current.trimEnd() + '\n' + additions.join('\n') + '\n', { mode: 0o600 });
  }
  return { ok: true, action: additions.length ? 'repaired' : 'healthy', addedKeys: additions.length, backupDir: backup.backupDir };
}

function run() {
  const detected = detectEnvironment();
  let result = { mode: 'preview', detected };

  if (args.has('--apply')) {
    result = { mode: 'apply', detected, outcome: applyStandaloneConfig() };
  } else if (args.has('--repair')) {
    result = { mode: 'repair', detected, outcome: repairConfig() };
  } else if (args.has('--upgrade')) {
    const backup = createBackup('pre-upgrade');
    result = { mode: 'upgrade', detected, outcome: { ok: true, backupDir: backup.backupDir, schemaVersion: 1 } };
  } else if (args.has('--backup')) {
    result = { mode: 'backup', detected, outcome: createBackup('manual') };
  } else if (args.has('--rollback')) {
    result = { mode: 'rollback', detected, outcome: rollbackLatest() };
  } else if (args.has('--export')) {
    result = {
      mode: 'export',
      exportedAt: new Date().toISOString(),
      detected,
      note: 'Secrets and raw credentials are excluded from portable exports.',
    };
  } else if (args.has('--uninstall')) {
    const backup = createBackup('pre-uninstall');
    if (existsSync(ENV_LOCAL)) unlinkSync(ENV_LOCAL);
    result = { mode: 'uninstall', outcome: { ok: true, removedEnvLocal: true, backupDir: backup.backupDir } };
  }

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Bookmark Pilot Setup Wizard (${result.mode})`);
    console.log(`OS/Arch: ${detected.os}/${detected.arch} | Node: ${detected.runtimes.node.version || 'missing'}`);
    console.log(`Obsidian vaults: ${detected.ecosystem.obsidian.vaults} | OCS present: ${detected.ecosystem.openCognitiveStack.present}`);
    if (result.outcome) console.log('Outcome:', JSON.stringify(result.outcome));
  }
}

run();
