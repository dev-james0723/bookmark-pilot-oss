import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCollectionSnapshot, mutateCollectionSnapshot } from '../lib/collection-store';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
const actualFetch=globalThis.fetch;
beforeEach(()=>{
  vi.stubEnv('SUPABASE_URL','https://store.example');
  vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-secret');
});
afterEach(()=>{vi.unstubAllEnvs();globalThis.fetch=actualFetch;});
function answer(data:unknown,status=200) {
  globalThis.fetch=vi.fn().mockResolvedValue(new Response(
    typeof data==='string'?data:JSON.stringify(data),
    {status,headers:{'content-type':'application/json'}}));
}
const credential={ownerId:'123'};
describe('collection store response integrity',()=>{
  it('does not turn a truncated successful read into a fresh empty collection',async()=>{
    answer('not valid json');
    await expect(readCollectionSnapshot(credential)).rejects.toThrow(/invalid|store|response/);
  });
  it('accepts only an explicit null snapshot as an empty library',async()=>{
    answer({});
    await expect(readCollectionSnapshot(credential)).rejects.toThrow(/invalid|store|response/);
    answer({snapshot:null});
    expect((await readCollectionSnapshot(credential)).collections).toEqual([]);
  });
  it('refuses a successful HTTP write when storage does not acknowledge persistence',async()=>{
    const saved={...emptyCollectionSnapshot(),revision:1};
    globalThis.fetch=vi.fn().mockResolvedValueOnce(Response.json({snapshot:null}))
      .mockResolvedValueOnce(Response.json({saved:false}));
    await expect(mutateCollectionSnapshot(credential,{
      expectedRevision:0,action:'create_collection',payload:{name:'private',platform:'note'},
    },'owner')).rejects.toThrow(/store|save|persist|ack/);
    expect(saved.collections).toHaveLength(0);
  });
});
