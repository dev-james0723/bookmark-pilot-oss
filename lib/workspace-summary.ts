import { PARENT_CATEGORIES } from './taxonomy';

export type WorkspaceRecord = { id: string; ai_related_projects?: string[]; primary_category?: string | null };
export type WorkspaceGroup = { name: string; count: number; bookmarkIds: string[] };

/** Deterministic projection of already-stored records. Never generates associations. */
export function summarizeWorkspace(rows: WorkspaceRecord[]): { loaded: number; projects: WorkspaceGroup[]; categories: WorkspaceGroup[] } {
  const unique = [...new Map(rows.map(row => [row.id, row])).values()];
  const projects = new Map<string, string[]>();
  const categories = new Map<string, string[]>();
  for (const row of unique) {
    for (const name of new Set(row.ai_related_projects ?? [])) {
      if (typeof name !== 'string' || !name.trim()) continue;
      projects.set(name, [...(projects.get(name) ?? []), row.id]);
    }
    const category = (PARENT_CATEGORIES as readonly string[]).includes(row.primary_category ?? '')
      ? row.primary_category! : 'Personal / Reference';
    categories.set(category, [...(categories.get(category) ?? []), row.id]);
  }
  const groups = (map: Map<string, string[]>) => [...map].map(([name, bookmarkIds]) => ({ name, count: bookmarkIds.length, bookmarkIds }));
  return {
    loaded: unique.length,
    projects: groups(projects).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    categories: PARENT_CATEGORIES.flatMap(name => categories.has(name) ? [{ name, count: categories.get(name)!.length, bookmarkIds: categories.get(name)! }] : []),
  };
}
