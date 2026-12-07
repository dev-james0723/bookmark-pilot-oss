import { contextRefSchema, type AgentXTurn, type ContextRef } from './contracts';

// No collection context until Bookmark Pilot has a real collection model.
export const contextProviders = [
  { type: 'bookmark', label: '@bookmark' }, { type: 'video', label: '@video' },
  { type: 'project', label: '@project' }, { type: 'topic', label: '@topic' },
  { type: 'tag', label: '@tag' }, { type: 'graph-node', label: '@graph' },
] as const;
export function pageContext(pathname: string, params: URLSearchParams): ContextRef[] {
  const refs: ContextRef[] = [];
  const bookmark = params.get('bookmark');
  if (bookmark) refs.push({ type: params.get('video') === '1' ? 'video' : 'bookmark', id: bookmark });
  const project = params.get('project');
  if (project) refs.push({ type: 'project', id: project });
  if (pathname === '/graph') for (const id of (params.get('nodes') || '').split(',').filter(Boolean).slice(0, 8)) refs.push({ type: 'graph-node', id });
  return refs.filter(ref => contextRefSchema.safeParse(ref).success);
}
export function contextScope(context: ContextRef[]) {
  return {
    bookmarkIds: context.filter(r => ['bookmark', 'video', 'graph-node'].includes(r.type)).map(r => r.id),
    projects: context.filter(r => r.type === 'project').map(r => r.id),
    tags: context.filter(r => ['topic', 'tag'].includes(r.type)).map(r => r.id),
    videoOnly: context.some(r => r.type === 'video'),
  };
}
export function normalizeTurn(turn: AgentXTurn) {
  return { ...turn, context: [...new Map(turn.context.map(r => [r.type + ':' + r.id, r])).values()] };
}
