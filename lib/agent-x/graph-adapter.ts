import { bookmarkSimilarity } from '../intelligence';
import type { BookmarkRecord } from './contracts';

export function queryGraph(items: BookmarkRecord[], ids: string[]) {
  const nodes = items.filter(item => ids.includes(item.id));
  const edges: Array<{ from: string; to: string; type: string; score: number; reason: string }> = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const score = bookmarkSimilarity(nodes[i], nodes[j]);
    const projects = (nodes[i].ai_related_projects || []).filter(p => nodes[j].ai_related_projects?.includes(p));
    if (projects.length || score > 0) edges.push({ from: nodes[i].id, to: nodes[j].id,
      type: projects.length ? 'same_project' : 'metadata_similarity', score,
      reason: projects.length ? 'Shared saved project metadata: ' + projects.join(', ') : 'Shared saved taxonomy metadata; not a semantic supports/contradicts claim' });
  }
  return { nodes: nodes.map(n => ({ id: n.id, title: n.ai_title || n.title })), edges: edges.slice(0, 20),
    limitation: 'No persisted semantic graph edges yet; metadata relationships only.' };
}
