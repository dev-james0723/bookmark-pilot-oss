import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validAnnotation, validMultiSourceSyncId, type SyncItem } from '../obsidian-sync-contract';

/**
 * Open Cognitive Stack (C06/C07) Compatible Obsidian Bridge & Multi-Vault Discovery.
 * - Discovers authorized existing Obsidian vaults across macOS, Linux, and Windows.
 * - Supports explicit multi-vault selection; never silently creates a competing knowledge system.
 * - Uses OCS-compatible managed frontmatter (`ocs_id`, `ocs_scope`, `ocs_version`, `ocs_digest`, `ocs_managed: true`).
 * - Two-way annotation synchronization with SHA-256 digest conflict detection that preserves user edits.
 */

export interface DiscoveredObsidianVault {
  id: string;
  path: string;
  open: boolean;
  exists: boolean;
}

export function defaultObsidianConfigPath(platform: NodeJS.Platform = process.platform, home = homedir()): string {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  }
  if (platform === 'win32') {
    return join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'obsidian', 'obsidian.json');
  }
  return join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'obsidian', 'obsidian.json');
}

export function discoverObsidianVaults(configPath = defaultObsidianConfigPath()): DiscoveredObsidianVault[] {
  if (!existsSync(configPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf-8')) as {
      vaults?: Record<string, { path?: string; open?: boolean }>;
    };
    const vaults = raw.vaults ?? {};
    return Object.entries(vaults)
      .filter(([, meta]) => typeof meta?.path === 'string' && meta.path.length > 0)
      .map(([id, meta]) => ({
        id,
        path: meta.path!,
        open: Boolean(meta.open),
        exists: existsSync(meta.path!),
      }));
  } catch {
    return [];
  }
}

export interface ManagedObsidianNote {
  ocsId: string;
  ocsScope: string;
  ocsVersion: number;
  ocsDigest: string;
  markdown: string;
  annotation: string;
}

export function renderManagedObsidianNote(params: {
  item: SyncItem;
  scope: string;
  version: number;
  wikilinks?: string[];
}): ManagedObsidianNote {
  const ocsId = `bp_${params.item.id}`;
  const annotation = validAnnotation(params.item.notes) ? params.item.notes : '';
  const links = (params.wikilinks ?? []).map((w) => `[[${w.replace(/[\[\]]/g, '')}]]`).join(' ');
  const body = [
    `# ${params.item.title}`,
    '',
    `- Source: ${params.item.source_url}`,
    params.item.tags.length ? `- Tags: ${params.item.tags.map((t) => `#${t.replace(/\s+/g, '-')}`).join(' ')}` : '',
    links ? `- Links: ${links}` : '',
    '',
    '## Summary',
    params.item.summary || '_No AI summary generated._',
    '',
    '## Notes',
    '<!-- bp:annotation:start -->',
    annotation,
    '<!-- bp:annotation:end -->',
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  const ocsDigest = createHash('sha256').update(body).digest('hex');
  const frontmatter = [
    '---',
    `ocs_id: ${JSON.stringify(ocsId)}`,
    `ocs_scope: ${JSON.stringify(params.scope)}`,
    `ocs_version: ${params.version}`,
    `ocs_digest: ${JSON.stringify(ocsDigest)}`,
    'ocs_managed: true',
    `source_url: ${JSON.stringify(params.item.source_url)}`,
    '---',
    '',
  ].join('\n');

  return {
    ocsId,
    ocsScope: params.scope,
    ocsVersion: params.version,
    ocsDigest,
    markdown: frontmatter + body + '\n',
    annotation,
  };
}

export interface AnnotationSyncOutcome {
  status: 'updated' | 'unchanged' | 'conflict_preserved_user_edit';
  note?: ManagedObsidianNote;
  userEditedContentPreserved: boolean;
  reason?: string;
}

/**
 * Two-way revision-aware annotation sync.
 * If the note on disk was modified by the user outside the managed annotation block
 * (digest mismatch against last known `expectedDigest`), NEVER overwrite user content;
 * report a conflict for safe recovery.
 */
export function syncObsidianAnnotation(params: {
  currentDiskMarkdown: string;
  expectedDigest: string;
  incomingItem: SyncItem;
  scope: string;
  nextVersion: number;
}): AnnotationSyncOutcome {
  const normalizedDisk = params.currentDiskMarkdown.replace(/\r\n/g, '\n');
  const bodyMatch = normalizedDisk.split(/^---\n[\s\S]*?\n---\n\n?/);
  const currentBody = (bodyMatch[1] ?? normalizedDisk).trimEnd();
  const actualDigest = createHash('sha256').update(currentBody).digest('hex');

  if (actualDigest !== params.expectedDigest) {
    return {
      status: 'conflict_preserved_user_edit',
      userEditedContentPreserved: true,
      reason: 'Vault note digest differs from last managed digest; user edits preserved without overwrite.',
    };
  }

  if (!validAnnotation(params.incomingItem.notes)) {
    return {
      status: 'conflict_preserved_user_edit',
      userEditedContentPreserved: true,
      reason: 'Incoming annotation failed safety validation.',
    };
  }

  const next = renderManagedObsidianNote({
    item: params.incomingItem,
    scope: params.scope,
    version: params.nextVersion,
  });

  if (next.ocsDigest === actualDigest) {
    return { status: 'unchanged', note: next, userEditedContentPreserved: true };
  }

  return { status: 'updated', note: next, userEditedContentPreserved: true };
}

export interface OcsGraphSnapshot {
  scope: string;
  generated_at: string;
  nodes: Array<{ id: string; title: string; path: string; kind: string; observed: boolean }>;
  edges: Array<{ source: string; target: string; type: string; basis: 'evidence' | 'inferred' | 'proposed' }>;
  completeness: 'complete' | 'partial';
}

export function buildOcsGraphSnapshot(
  scope: string,
  items: Array<{ id: string; title: string; tags: string[]; platform: string }>,
  completeness: 'complete' | 'partial' = 'complete',
): OcsGraphSnapshot {
  const nodes: OcsGraphSnapshot['nodes'] = [];
  const edges: OcsGraphSnapshot['edges'] = [];
  const tagNodes = new Set<string>();

  for (const item of items) {
    if (!validMultiSourceSyncId(item.id)) continue;
    const nodeId = `bp_${item.id}`;
    nodes.push({
      id: nodeId,
      title: item.title,
      path: `OCS/Bookmarks/${nodeId}.md`,
      kind: `bookmark:${item.platform}`,
      observed: true,
    });
    for (const tag of item.tags) {
      const tagId = `tag_${tag.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`;
      if (!tagNodes.has(tagId)) {
        tagNodes.add(tagId);
        nodes.push({
          id: tagId,
          title: tag,
          path: `OCS/Topics/${tagId}.md`,
          kind: 'topic',
          observed: true,
        });
      }
      edges.push({ source: nodeId, target: tagId, type: 'relates_to', basis: 'evidence' });
    }
  }

  return {
    scope,
    generated_at: new Date().toISOString(),
    nodes,
    edges,
    completeness,
  };
}
