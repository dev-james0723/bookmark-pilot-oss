import type { BookmarkData } from './contracts';
export async function ownerMemory(data: BookmarkData) {
  const [focus, decisions, actions, watchedSources] = await Promise.all([data.focus(), data.decisions(), data.actions(), data.watchedSources()]);
  return { focus: focus.slice(0, 12), decisions: decisions.slice(0, 8), actions: actions.slice(0, 8), watchedSources: watchedSources.slice(0, 8),
    provenance: 'Explicit Bookmark Pilot owner state', inferredPreferences: [] };
}
