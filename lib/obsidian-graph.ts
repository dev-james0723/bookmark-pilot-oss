/** Browser-only read model of the existing Social Intelligence Obsidian vault.
 * No uploads, inferred edges, or access outside the selected directory. */
export type VaultNote = { path: string; text: string };
export type VaultNode = { id: string; title: string; kind: string; postId?: string };
export type VaultEdge = { from: string; to: string };
export type VaultGraph = { nodes: VaultNode[]; edges: VaultEdge[]; unresolved: number; scanned: number };

export const VAULT_SCOPE = 'Social Intelligence';
const folders = new Set(['Bookmarks', 'Topics', 'Platforms', 'Repositories', 'Teams and Projects', 'AC', 'AC Research']);
const kinds = new Set(['bookmark', 'topic', 'platform', 'repository', 'target', 'research', 'ac-agent']);
export const MAX_NOTE_BYTES = 512 * 1024;
export const MAX_NOTES = 4000;

function cleanPath(path: string) {
  return path.normalize('NFC').replace(/\.md$/i, '');
}
export function isVaultNotePath(path: string) {
  const parts = path.split('/');
  return parts.length >= 3 && parts[0] === VAULT_SCOPE && folders.has(parts[1]) &&
    parts.every(p => p && p !== '.' && p !== '..' && !p.startsWith('.') && !p.includes('\\')) &&
    /\.md$/i.test(parts.at(-1) || '');
}
function scalar(value: string) {
  try { const parsed: unknown = JSON.parse(value); return typeof parsed === 'string' ? parsed : ''; }
  catch { return value.replace(/^['"]|['"]$/g, '').trim(); }
}
function meta(text: string) {
  const match = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  const fields: Record<string, string> = Object.create(null);
  for (const line of match[1].split(/\r?\n/)) {
    const entry = line.match(/^([a-z_]+):\s*(.+)$/);
    if (entry) fields[entry[1]] = scalar(entry[2]);
  }
  return { fields, body: text.replace(/^\uFEFF/, '').slice(match[0].length) };
}
export function xPostId(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !['x.com','www.x.com','twitter.com','www.twitter.com'].includes(u.hostname.toLowerCase()) || u.username || u.password || u.port) return;
    return u.pathname.match(/^\/[^/]+\/status\/(\d{1,25})(?:\/|$)/)?.[1];
  } catch { return; }
}
function links(body: string) {
  // Raw post text and research receipts are fenced in generated notes.
  // Ignore code fences and HTML comments; only actual Markdown wikilinks count.
  const text = body.replace(/<!--[\s\S]*?-->/g, '');
  const targets: string[] = [];
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^\s{0,3}(\x60{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    for (const match of line.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]/g)) {
      const target = match[1].split('|')[0].split('#')[0].trim();
      if (target) targets.push(cleanPath(target));
    }
  }
  return targets;
}
export function buildVaultGraph(notes: VaultNote[]): VaultGraph {
  const byPath = new Map<string, { node: VaultNode; body: string }>();
  for (const note of notes) {
    if (!isVaultNotePath(note.path)) continue;
    const parsed = meta(note.text);
    if (!parsed || !kinds.has(parsed.fields.kind)) continue;
    const id = cleanPath(note.path);
    const node: VaultNode = {
      id, title: (parsed.fields.title || id.split('/').at(-1) || 'Untitled').slice(0, 220),
      kind: parsed.fields.kind,
    };
    if (node.kind === 'bookmark') node.postId = xPostId(parsed.fields.source_url || '');
    byPath.set(id, { node, body: parsed.body });
  }
  const names = new Map<string, string[]>();
  for (const id of byPath.keys()) {
    const basename = id.split('/').at(-1) || '';
    names.set(basename, [...(names.get(basename) || []), id]);
  }
  const edges = new Map<string, VaultEdge>();
  let unresolved = 0;
  for (const [id, item] of byPath) {
    for (const target of links(item.body)) {
      const full = target.startsWith(VAULT_SCOPE + '/') ? target : VAULT_SCOPE + '/' + target;
      const sameFolder = id.slice(0, id.lastIndexOf('/') + 1) + target;
      const candidates = names.get(target) || [];
      const to = byPath.has(target) ? target : byPath.has(full) ? full :
        byPath.has(sameFolder) ? sameFolder : !target.includes('/') && candidates.length === 1 ? candidates[0] : undefined;
      if (!to) { unresolved++; continue; }
      if (to === id) continue;
      const [a,b] = [id,to].sort();
      edges.set(JSON.stringify([a,b]), { from:a, to:b });
    }
  }
  return { nodes: [...byPath.values()].map(v => v.node).sort((a,b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()], unresolved, scanned: notes.length };
}
export function findVaultPost(graph: VaultGraph, postId: string) {
  const matching = graph.nodes.filter(node => node.postId === postId);
  return matching.length === 1 ? matching[0] : undefined;
}
export function vaultNeighborhood(graph: VaultGraph, focus: string, depth = 1) {
  const ids = new Set([focus]);
  for (let step = 0; step < depth; step++) {
    const prior = new Set(ids);
    for (const edge of graph.edges) {
      if (prior.has(edge.from)) ids.add(edge.to);
      if (prior.has(edge.to)) ids.add(edge.from);
    }
  }
  return { nodes: graph.nodes.filter(node => ids.has(node.id)),
    edges: graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)) };
}
export function obsidianGraphHref(id: string) {
  return '/graph?bookmark=' + encodeURIComponent(id);
}
