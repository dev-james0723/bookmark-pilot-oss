import {it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {applyInstagramSourcePage,instagramSourceTokenHash} from '../lib/instagram-source';
import {emptyCollectionSnapshot} from '../lib/collection-intelligence';
import {applyCollectionMutation} from '../lib/collection-actions';
const page={account:'fixture',collection:{providerId:'42',name:'Saved art'},items:[{code:'aBc',kind:'reel',caption:'source text',author:'creator'}]};
it('ingests only scoped Instagram source data, retains classification and deduplicates retries',()=>{
 const first=applyInstagramSourcePage(emptyCollectionSnapshot(),'fixture',page);
 expect(first.collections[0]).toMatchObject({id:'ig_fixture_42',connected:false,privacyScope:'personal',sync:{method:'instagrapi_connector_reported',complete:false}});
 expect(first.items[0]).toMatchObject({sourceUrl:'https://www.instagram.com/reel/aBc/',coverage:{text:true,video:false,images:false,transcript:false}});
 expect(first.memberships).toHaveLength(1);
 expect(applyInstagramSourcePage(first,'fixture',page)).toBe(first);
 expect(()=>applyInstagramSourcePage(first,'other',page)).toThrow(/account-mismatch/);
 expect(()=>applyInstagramSourcePage(first,'fixture',{...page,ownerId:'999'})).toThrow();
 expect(()=>applyInstagramSourcePage(first,'fixture',{...page,items:[{...page.items[0],memory:'forged'}]})).toThrow();
 expect(()=>applyInstagramSourcePage(first,'fixture',{...page,collection:{...page.collection,providerId:'../private'}})).toThrow();
 expect(()=>applyCollectionMutation(first,{expectedRevision:1,action:'instagram_source_ingest',payload:{data:{}}},'owner')).toThrow(/forbidden/);
 expect(()=>instagramSourceTokenHash('Bearer bp_collection_worker_'+'a'.repeat(43))).toThrow();
 expect(instagramSourceTokenHash('Bearer bp_instagram_source_'+'a'.repeat(43))).toMatch(/^[a-f0-9]{64}$/);
});
it('isolates source grant, enforces expiry/revocation/account, denies direct roles, rejects stale CAS',async()=>{
 const db=new PGlite();
 try{
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text); INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123'); GRANT SELECT,UPDATE ON bookmark_pilot_x_connection TO service_role;");
  for(const f of ['202611260001_collection_intelligence.sql','202611290001_collection_scoped_read.sql','202611290002_collection_verified_binding.sql','202611290003_collection_worker_proposals.sql','20261129123541_instagram_instagrapi_source_grants.sql'])
    await db.exec(await readFile('supabase/migrations/'+f,'utf8'));
  const rpc=async(sql:string,args:unknown[]) => (await db.query<{r:unknown}>('SELECT '+sql+' AS r',args)).rows[0].r;
  const h='a'.repeat(64),h2='b'.repeat(64);
  expect(await rpc('bookmark_instagram_pair($1,$2,$3)',['999','fixture',h])).toBeNull();
  expect(await rpc('bookmark_instagram_pair($1,$2,$3)',['123','fixture',h])).toMatchObject({paired:true,account:'fixture'});
  expect(await rpc('bookmark_instagram_resolve($1)',[h])).toEqual({ownerId:'123',account:'fixture'});
  expect(await rpc('bookmark_instagram_resolve($1)',[h2])).toBeNull();
  const snapshot=applyInstagramSourcePage(emptyCollectionSnapshot(),'fixture',page);
  const cas=(hash:string,account:string,rev:number,s:unknown)=>rpc('bookmark_instagram_source_cas($1,$2,$3,$4,$5)',[hash,'123',account,rev,s===null?null:JSON.stringify(s)]);
  expect(await cas(h,'other',0,snapshot)).toBeNull();
  expect(await cas(h,'fixture',0,snapshot)).toMatchObject({accepted:true,revision:1});
  expect(await cas(h,'fixture',0,snapshot)).toEqual({conflict:true});
  expect(await cas(h,'fixture',1,null)).toMatchObject({accepted:true,replayed:true,revision:1});
  expect(await rpc('bookmark_instagram_source_status($1)',['123'])).toMatchObject({paired:true,lastSavedRevision:1});
  await db.exec('SET ROLE anon');
  await expect(rpc('bookmark_instagram_resolve($1)',[h])).rejects.toThrow(/permission denied/);
  await db.exec('RESET ROLE');
  await db.exec("update bookmark_instagram_source_grants set expires_at=now()-interval '1 second'");
  expect(await rpc('bookmark_instagram_resolve($1)',[h])).toBeNull();
  expect(await cas(h,'fixture',1,null)).toBeNull();
  expect(await rpc('bookmark_instagram_pair($1,$2,$3)',['123','fixture',h2])).toMatchObject({paired:true});
  expect(await rpc('bookmark_instagram_resolve($1)',[h])).toBeNull();
  expect(await rpc('bookmark_instagram_revoke($1)',['123'])).toBe(true);
  expect(await cas(h2,'fixture',1,null)).toBeNull();
  await rpc('bookmark_instagram_pair($1,$2,$3)',['123','fixture',h]);
  await db.exec("UPDATE bookmark_pilot_x_connection SET user_id='456' WHERE id='owner'; UPDATE bookmark_pilot_x_connection SET user_id='123' WHERE id='owner';");
  expect(await rpc('bookmark_instagram_resolve($1)',[h])).toBeNull();
 }finally{await db.close();}
},30000);
