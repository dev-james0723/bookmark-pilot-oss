import { expect,it } from 'vitest';
import { localRecall } from '../lib/agent-x/local-recall';
import * as offline from '../lib/offline-db';
it('keeps offline source and user-note matches distinct from generated summaries',()=>{
  const items=[{id:'1',source_url:'https://x.com/i/status/1',text:'Original polyrhythm wording',ai_summary:'Generated summary',notes:'voicing',first_seen_at:'2026-09-27T00:00:00Z',published_at:null,coverage:'post-only'}];
  expect(localRecall('polyrhythm',items)[0]).toMatchObject({excerpt:'Original polyrhythm wording',coverage:'source',publishedAt:null,captureCoverage:'post-only'});
  expect(localRecall('voicing',items)[0]).toMatchObject({excerpt:'voicing',coverage:'annotation'});
});
it('merges a paginated library cache without evicting previously saved bookmark IDs',()=>{
  expect(typeof offline.mergeOfflineBookmarks).toBe('function');
  const result=offline.mergeOfflineBookmarks([{id:'old',text:'Keep'},{id:'same',text:'Old'}],[{id:'new',text:'New'},{id:'same',text:'Updated'}]);
  expect(result).toEqual([{id:'old',text:'Keep'},{id:'same',text:'Updated'},{id:'new',text:'New'}]);
});
it('retains known observation dates in legacy cached schema-shaped rows',()=>{
  const items=[{id:'1',text:'Original polyrhythm wording',source_url:'https://x.com/i/status/1',first_seen_at:'2026-09-27T00:00:00Z',last_seen_at:'2026-10-01T01:02:03Z'}];
  expect(localRecall('polyrhythm',items)[0].observedAt).toBe('2026-10-01T01:02:03Z');
});
it('returns the matching title or video summary as generated analysis offline',()=>{
  const items=[{id:'1',title:'Polyrhythm study',text:'Unrelated wording',video_summary:'Counterpoint demonstration',source_url:'https://x.com/i/status/1',first_seen_at:'2026-09-27'}];
  for(const query of ['polyrhythm','counterpoint']) {
    const evidence=localRecall(query,items)[0];
    expect(evidence.coverage).toBe('analysis');
    expect(evidence.excerpt.toLowerCase()).toContain(query);
  }
});
