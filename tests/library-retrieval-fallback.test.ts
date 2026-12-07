import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/store', () => ({ listStoredBookmarks: vi.fn(),listBookmarkInventory:vi.fn() }));
import { listStoredBookmarks,listBookmarkInventory } from '../lib/store';
import { retrieveLibraryEvidence } from '../lib/library-retrieval';

const items = [
  { id: 'design', source_url: 'https://example.com/design', first_seen_at: '2026-09-26', text: 'Web design: start with clear hierarchy and readable typography.', primary_tag: 'Web Design', ai_related_projects: ['Bookmark Pilot'], content_type: 'article' },
  { id: 'video', source_url: 'https://example.com/video', first_seen_at: '2026-09-26', text: 'Web design animation walkthrough.', primary_tag: 'Web Design', ai_related_projects: ['Rafii'], content_type: 'video', has_video: true },
];
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
function hybrid(evidence: unknown[]) {
  vi.stubEnv('SUPABASE_URL', 'https://fixture.example'); vi.stubEnv('SUPABASE_SYNC_SECRET', 'fixture-only');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ evidence })));
  vi.mocked(listStoredBookmarks).mockResolvedValue(items);
  vi.mocked(listBookmarkInventory).mockResolvedValue({items,status:{loaded:2,totalStored:2,complete:true,lastSuccessAt:'2026-09-27T09:00:19Z',observedAt:'2026-10-18T00:00:00Z',stale:true}});
}
describe('Intelligence retrieval empty-index fallback', () => {
  it('recovers English saved evidence for a natural language query when the semantic index is empty', async () => {
    hybrid([]);
    const result = await retrieveLibraryEvidence('What are the most useful web design ideas in my saved library?', { limit: 12 });
    expect(result.mode).toBe('lexical-fallback'); expect(result.evidence.map(e => e.bookmark_id)).toContain('design');
    expect(result.evidence[0].excerpt).toContain('hierarchy');
  });
  it('uses existing mixed-language keyword recall without another semantic stack', async () => {
    hybrid([]);
    expect((await retrieveLibraryEvidence('我 save 過邊啲 web design ideas？')).evidence).toHaveLength(2);
  });
  it('retains populated hybrid evidence while validating it against one current inventory snapshot', async () => {
    hybrid([{ bookmark_id: 'design', chunk_id: 'chunk-1',chunk_kind:'post',excerpt:items[0].text }]);
    const result = await retrieveLibraryEvidence('web design');
    expect(result.mode).toBe('hybrid'); expect(result.evidence[0].chunk_id).toBe('chunk-1');
    expect(listStoredBookmarks).not.toHaveBeenCalled();
    expect(listBookmarkInventory).toHaveBeenCalledTimes(1);expect(result.library?.stale).toBe(true);
  });
  it('applies bookmark/project/type/video scope before ranking the lexical fallback', async () => {
    hybrid([]);
    expect((await retrieveLibraryEvidence('web design', { bookmarkIds: ['video'], videoOnly: true, project: 'rafii', contentType: 'video', limit: 1 })).evidence.map(e => e.bookmark_id)).toEqual(['video']);
    expect((await retrieveLibraryEvidence('web design', { bookmarkIds: [] })).evidence).toEqual([]);
    expect((await retrieveLibraryEvidence('web design', { project: 'Unknown' })).evidence).toEqual([]);
  });
  it('returns matching user notes with annotation provenance even when hybrid search has other hits',async()=>{
    hybrid([{bookmark_id:'design',chunk_id:'chunk-1',chunk_kind:'post',excerpt:items[0].text}]);
    vi.mocked(listBookmarkInventory).mockResolvedValue({items:[...items,{id:'notes',text:'Unrelated source',notes:'polyrhythm',source_url:'https://x.com/i/status/3',first_seen_at:'2026-09-27'}],status:{loaded:3,totalStored:3,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true}});
    const result=await retrieveLibraryEvidence('polyrhythm');
    expect(result.evidence.find(e=>e.bookmark_id==='notes')).toMatchObject({excerpt:'polyrhythm',chunk_kind:'note'});
  });
  it('returns correctly labelled title-only matches without discarding the limited result set',async()=>{
    hybrid([]);
    const rows=[{id:'title',title:'Polyrhythm study',text:'Unrelated wording',source_url:'https://x.com/i/status/title',first_seen_at:'2026-09-27'},
      {id:'source',text:'A polyrhythm demonstration',source_url:'https://x.com/i/status/source',first_seen_at:'2026-09-27'}];
    const result=await retrieveLibraryEvidence('polyrhythm',{limit:1,inventory:{items:rows,status:{loaded:2,totalStored:2,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true}}});
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({bookmark_id:'title',chunk_kind:'ai_summary'});
    expect(result.evidence[0].excerpt).toContain('Polyrhythm study');
  });
  it('recalls terminology stored only in the generated video summary',async()=>{
    hybrid([]);
    const result=await retrieveLibraryEvidence('counterpoint',{inventory:{items:[{id:'video-summary',video_summary:'Counterpoint demonstration',source_url:'https://x.com/i/status/video-summary',first_seen_at:'2026-09-27'}],status:{loaded:1,totalStored:1,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true}}});
    expect(result.evidence[0]).toMatchObject({chunk_kind:'ai_summary',excerpt:'Counterpoint demonstration'});
  });
});
