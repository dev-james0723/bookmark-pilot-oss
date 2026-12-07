import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {encodeSession} from '../lib/x-session';
import {emptyCollectionSnapshot} from '../lib/collection-intelligence';
import {GET as ownerGET,POST as ownerPOST} from '../app/api/collections/instagram/route';
import {GET as sourceGET,POST as sourcePOST} from '../app/api/collections/instagram/source/route';
import {GET as bridgeGET} from '../app/api/collections/bridge/route';
const secret=Buffer.alloc(32,4).toString('base64');
const token='bp_instagram_source_'+'a'.repeat(43);
const requestFetch=vi.fn();
beforeEach(()=>{
 vi.stubEnv('X_CLIENT_ID','fixture');vi.stubEnv('X_CLIENT_SECRET','fixture');vi.stubEnv('TOKEN_ENCRYPTION_KEY',secret);vi.stubEnv('APP_URL','https://pilot.example');vi.stubEnv('X_OWNER_USERNAME','owner');
 vi.stubEnv('SUPABASE_URL','https://db.example');vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-secret');
 requestFetch.mockReset();vi.stubGlobal('fetch',requestFetch);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
const cookie=(name='owner')=>'bp_x_session='+encodeSession({accessToken:'fixture',expiresAt:Date.now()+60000,scope:'bookmark.read',userId:'123',username:name},secret);
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const p={account:'fixture',collection:{providerId:'42',name:'Test'},items:[{code:'abc',kind:'p',caption:'source',author:'creator'}]};
it('owner pairing requires sealed actual owner and same-origin, source grants never act as worker or owner',async()=>{
 expect((await ownerGET(new NextRequest('https://pilot.example/api/collections/instagram'))).status).toBe(401);
 expect((await ownerGET(new NextRequest('https://pilot.example/api/collections/instagram',{headers:{cookie:cookie('other')}}))).status).toBe(403);
 expect((await ownerPOST(new NextRequest('https://pilot.example/api/collections/instagram',{method:'POST',headers:{cookie:cookie(),origin:'https://foreign.example','Content-Type':'application/json'},body:'{}'}))).status).toBe(403);
 expect((await sourceGET(new NextRequest('https://pilot.example/api/collections/instagram/source',{headers:{authorization:'Bearer bp_collection_worker_'+'a'.repeat(43)}}))).status).toBe(401);
 expect((await bridgeGET(new NextRequest('https://pilot.example/api/collections/bridge',{headers:{authorization:'Bearer '+token}}))).status).toBe(401);
 expect(requestFetch).not.toHaveBeenCalled();
});
it('source route hashes bearer and does not return the private snapshot or owner id',async()=>{
 requestFetch.mockImplementation(async (_url:string,opts:RequestInit)=>{
  const body=JSON.parse(String(opts.body));
  expect(JSON.stringify(body)).not.toContain(token);
  if(body.action==='collection_instagram_resolve')return json({ownerId:'123',account:'fixture'});
  if(body.action==='collection_state_read')return json({snapshot:null});
  if(body.action==='collection_instagram_cas'){
   expect(body.source_owner_id).toBe('123');expect(body.account).toBe('fixture');
   expect(body.snapshot.collections[0].id).toBe('ig_fixture_42');
   return json({accepted:true,revision:1,replayed:false});
  }
  throw Error('unexpected action');
 });
 const headers={authorization:'Bearer '+token,'Content-Type':'application/json'};
 const probe=await sourceGET(new NextRequest('https://pilot.example/api/collections/instagram/source',{headers}));
 expect(await probe.json()).toEqual({paired:true,account:'fixture',scope:'instagram_source'});
 const accepted=await sourcePOST(new NextRequest('https://pilot.example/api/collections/instagram/source',{method:'POST',headers,body:JSON.stringify(p)}));
 expect(await accepted.json()).toEqual({accepted:true,revision:1,replayed:false});
 expect(accepted.headers.get('cache-control')).toContain('no-store');
 const count=requestFetch.mock.calls.length;
 const wrong=await sourcePOST(new NextRequest('https://pilot.example/api/collections/instagram/source',{method:'POST',headers,body:JSON.stringify({...p,account:'foreign'})}));
 expect(wrong.status).toBe(403);
 expect(requestFetch.mock.calls.slice(count).every(c=>JSON.parse(String(c[1].body)).action!=='collection_instagram_cas')).toBe(true);
});
