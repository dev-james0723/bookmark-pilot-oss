import { describe, expect, it } from 'vitest';
import { buildLibraryChunks } from '../lib/library-chunks';
import { searchLibrary } from '../lib/library-search';
import { deterministicAnswer } from '../lib/library-evidence';
import { RetrievalAdapter } from '../lib/agent-x/retrieval-adapter';
import { FakeData } from './agent-x/fixtures';

describe('source-grounded knowledge', () => {
  it('never labels a generated title as original post text', () => {
    const chunks = buildLibraryChunks({ id:'1', text:'Original wording.', ai_title:'Generated interpretation' });
    expect(chunks.find(c => c.chunk_kind === 'post')?.content).toBe('Original wording.');
    expect(chunks.find(c => c.chunk_kind === 'ai_summary')?.content).toContain('Generated interpretation');
    expect(buildLibraryChunks({ id:'2', ai_title:'Generated only' }).some(c => c.chunk_kind === 'post')).toBe(false);
  });
  it('finds saved annotations and transcript-only terminology', () => {
    const rows = [{ id:'1', source_url:'https://x.com/i/status/1', first_seen_at:'2026-09-27', notes:'polyrhythm', video_transcript_excerpt:'voicing', ai_summary:'counterpoint' }];
    for (const term of ['polyrhythm','voicing','counterpoint']) expect(searchLibrary(term, rows).map(r => r.item.id)).toEqual(['1']);
  });
  it('counts distinct bookmarks instead of excerpts', () => {
    expect(deterministicAnswer([{bookmark_id:'1'}, {bookmark_id:'1'}] as never)).toBe('I found 1 relevant item in your library.');
  });
  it('uses current original text and propagates source dates instead of old contaminated chunks', async () => {
    const data = new FakeData();
    data.bookmarks = async () => [{id:'1', text:'Original wording.', source_url:'https://x.com/i/status/1', first_seen_at:'2026-09-27T00:00:00Z', published_at:'2026-09-26T00:00:00Z', observed_at:'2026-09-27T01:00:00Z', coverage:'post-only', ai_title:'Generated'}];
    const adapter = new RetrievalAdapter(data, async () => ({mode:'hybrid', evidence:[{bookmark_id:'1',chunk_id:'old',title:'Generated',excerpt:'Generated\nOriginal wording.',source_url:'https://x.com/i/status/1',chunk_kind:'post'} as never]}));
    const result = await adapter.search({query:'wording'}, []);
    expect(result.evidence[0].excerpt).toBe('Original wording.');
    expect(result.evidence[0]).toMatchObject({publishedAt:'2026-09-26T00:00:00Z',observedAt:'2026-09-27T01:00:00Z',captureCoverage:'post-only'});
  });
  it('does not call the remote retriever for an empty scope', async () => {
    let calls=0;
    const adapter=new RetrievalAdapter(new FakeData(), async()=>{calls++;return {mode:'hybrid',evidence:[]};});
    expect((await adapter.search({query:'memory'}, [{type:'bookmark',id:'absent'}])).evidence).toEqual([]);
    expect(calls).toBe(0);
  });
  it('keeps an explicitly empty tool bookmark scope empty', async () => {
    let calls=0;
    const adapter=new RetrievalAdapter(new FakeData(),async()=>{calls++;return {mode:'hybrid',evidence:[]};});
    expect(await adapter.search({query:'memory',bookmarkIds:[]},[])).toEqual({mode:'empty-scope',evidence:[]});
    expect(calls).toBe(0);
  });
  it('spends a small evidence budget across distinct bookmarks before repeated chunks',async()=>{
    const data=new FakeData();
    const adapter=new RetrievalAdapter(data,async()=>({mode:'hybrid',evidence:[['agent-memory','a'],['agent-memory','b'],['unrelated','c']].map(([id,chunk])=>({bookmark_id:id,chunk_id:chunk,chunk_kind:'post',excerpt:'text'} as never))}));
    expect((await adapter.search({query:'memory',limit:2},[])).evidence.map(e=>e.bookmarkId)).toEqual(['agent-memory','unrelated']);
  });
  it('rehydrates previous citations from current in-scope source instead of stale saved text',async()=>{
    const adapter=new RetrievalAdapter(new FakeData(),async()=>({mode:'hybrid',evidence:[]}));
    expect(typeof adapter.rehydrate).toBe('function');
    const old=[{evidenceId:'old',bookmarkId:'agent-memory',title:'Old',excerpt:'Obsolete or generated text',coverage:'source',origin:'library',whyRelevant:'Prior turn'}];
    const current=await adapter.rehydrate(old as never,[]);
    expect(current[0].excerpt).toContain('Agents should not');expect(current[0].excerpt).not.toContain('Obsolete');
    expect(await adapter.rehydrate(old as never,[{type:'bookmark',id:'unrelated'}])).toEqual([]);
  });
});
