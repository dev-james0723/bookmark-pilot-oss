import { describe, expect, it } from 'vitest';
import { summarizeWorkspace } from '../lib/workspace-summary';

describe('real workspace summaries', () => {
  it('never fabricates projects or graph nodes for empty records', () => {
    expect(summarizeWorkspace([])).toEqual({ loaded: 0, projects: [], categories: [] });
  });
  it('counts each bookmark once per project and deduplicates repeated records', () => {
    const rows = [{ id: '1', ai_related_projects: ['Rafii', 'Rafii', 'D Festival'] }, { id: '2', ai_related_projects: ['Rafii'] }, { id: '2', ai_related_projects: ['Rafii'] }];
    expect(summarizeWorkspace(rows).projects).toEqual([{ name: 'Rafii', count: 2, bookmarkIds: ['1', '2'] }, { name: 'D Festival', count: 1, bookmarkIds: ['1'] }]);
    expect(summarizeWorkspace(rows).loaded).toBe(2);
  });
  it('retains exact project names for existing filter and context routes', () => {
    expect(summarizeWorkspace([{ id: 'a', ai_related_projects: ['作品集 / Work', '', '  '] }]).projects).toEqual([{ name: '作品集 / Work', count: 1, bookmarkIds: ['a'] }]);
  });
  it('uses the existing eight categories with a truthful Reference fallback', () => {
    const data = summarizeWorkspace([{ id: '1', primary_category: 'Technology' }, { id: '2', primary_category: 'Design' }, { id: '3', primary_category: 'Technology' }, { id: '4', primary_category: 'future' }]);
    expect(data.categories.map(x => [x.name, x.count])).toEqual([['Technology', 2], ['Design', 1], ['Personal / Reference', 1]]);
    expect(data.categories.reduce((sum, x) => sum + x.count, 0)).toBe(data.loaded);
  });
  it('does not mutate stored arrays or assign records without project evidence', () => {
    const rows = [{ id: 'a', ai_related_projects: ['Project B', 'Project A'] }, { id: 'b' }];
    const before = JSON.stringify(rows); summarizeWorkspace(rows); expect(JSON.stringify(rows)).toBe(before);
    expect(summarizeWorkspace([{ id: 'none' }]).projects).toEqual([]);
  });
});
