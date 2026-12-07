import { afterEach,expect,it,vi } from 'vitest';
import { loadOfflineLibrarySnapshot,saveOfflineLibrarySnapshot } from '../lib/offline-db';

// A request-queue fixture: transactions on this store serialize across connections,
// and requests issued from an onsuccess handler remain in their current transaction.
function indexedDbFixture() {
  type Request={result:unknown;onsuccess?:()=>void};
  let snapshot:unknown;
  const pending:Array<()=>void>=[];
  let active=false;
  function pump() {
    if(active||!pending.length)return;
    active=true;pending.shift()!();
  }
  const db={close:()=>undefined,transaction:()=>{
    const requests:Array<()=>void>=[];
    function request(work:()=>unknown) {
      const result:Request={result:undefined};
      requests.push(()=>{result.result=work();result.onsuccess?.();});
      return result;
    }
    const tx:{oncomplete?:()=>void;objectStore:()=>unknown}={objectStore:()=>({
      get:()=>request(()=>structuredClone(snapshot)),
      put:(value:unknown)=>{
        const copy=structuredClone(value);
        return request(()=>{snapshot=copy;return 'library-v2';});
      },
    })};
    function tick() {
      const next=requests.shift();
      if(next){next();queueMicrotask(tick);}
      else {tx.oncomplete?.();active=false;pump();}
    }
    pending.push(()=>queueMicrotask(tick));pump();return tx;
  }};
  return {open:()=>{
    const request:Request={result:db};
    queueMicrotask(()=>request.onsuccess?.());
    return request;
  }};
}

afterEach(()=>vi.unstubAllGlobals());
const bookmark=(id:string)=>({id,source_url:'https://example.test/'+id,first_seen_at:'2026-10-19T00:00:00.000Z'});
it('preserves the union of pages when separate connections save overlapping snapshots',async()=>{
  vi.stubGlobal('indexedDB',indexedDbFixture());
  await saveOfflineLibrarySnapshot([bookmark('base')],[]);
  await Promise.all([
    saveOfflineLibrarySnapshot([bookmark('page-a')],[]),
    saveOfflineLibrarySnapshot([bookmark('page-b')],[]),
  ]);
  const snapshot=await loadOfflineLibrarySnapshot();
  expect(snapshot?.bookmarks.map(row=>row.id).sort()).toEqual(['base','page-a','page-b']);
  expect(snapshot?.library).toMatchObject({loaded:3,complete:false,stale:true});
});
