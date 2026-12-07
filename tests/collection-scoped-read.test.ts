import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
import { collectionBearerHash } from '../lib/collection-store';

it('rejects legacy bearer and requires a new scope-bound credential format',()=>{
 expect(()=>collectionBearerHash('Bearer bp_collection_'+'a'.repeat(43))).toThrow('collection-scoped-token-required');
 expect(()=>collectionBearerHash('Bearer arbitrary')).toThrow('collection-token-required');
 expect(collectionBearerHash('Bearer bp_collection_read_'+'a'.repeat(43))).toMatch(/^[a-f0-9]{64}$/);
});
it('requires independent native proof and atomically isolates reads, revokes on policy or identity changes and denies untrusted roles',async()=>{
 const db=new PGlite();
 try{
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text); INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123');");
  for(const file of ['202611260001_collection_intelligence.sql','202611290001_collection_scoped_read.sql'])await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  const rpc=async(sql:string,args:unknown[]) => (await db.query<{result:unknown}>('SELECT '+sql+' AS result',args)).rows[0].result;
  const verifiedAt='2026-11-29T12:00:00Z';
  const collection=(id:string)=>({id,name:id,purpose:'test',outcome:'test',platform:'instagram',connected:true,privacyScope:'personal',authorizedWorkspaces:[],nativeAgentBinding:{status:'verified',workspaceId:'personal',agentId:'agent-'+id,verifiedAt}});
  const item=(id:string,platform='instagram',originCollectionId?:string)=>({id,platform,text:id,sourceId:id,coverage:{text:true,images:true,video:true,transcript:true},...(originCollectionId?{originCollectionId}:{}),evidence:[{id:'public',kind:'caption',text:'PUBLIC'},{id:'own',kind:'owner_note',collectionId:'c1',text:'OWN'},{id:'other',kind:'owner_note',collectionId:'c2',text:'SECRET'},{id:'legacy',kind:'generated',text:'LEGACY_SECRET'}]});
  const state={...emptyCollectionSnapshot(),revision:1,collections:[collection('c1'),collection('c2')],items:[item('shared'),item('private-note','note','c2'),item('own-note','note','c1'),item('foreign'),item('legacy-note','note')],memberships:[{collectionId:'c1',itemId:'shared',active:true},{collectionId:'c1',itemId:'private-note',active:true},{collectionId:'c1',itemId:'own-note',active:true},{collectionId:'c1',itemId:'legacy-note',active:true},{collectionId:'c2',itemId:'foreign',active:true}]};
  const save=async(s:typeof state,rev:number)=>rpc('bookmark_collection_compare_set($1,$2,$3)',['123',rev,JSON.stringify({...s,revision:rev+1})]);
  const issue=async(h:string,c='c1',o='123')=>rpc('bookmark_collection_issue_read($1,$2,$3)',[o,c,h]);
  const read=async(h:string,c='c1')=>rpc('bookmark_collection_read_scoped($1,$2)',[h,c]);
  const h='a'.repeat(64),h2='b'.repeat(64),h3='c'.repeat(64),h4='d'.repeat(64),h5='e'.repeat(64),h6='f'.repeat(64);
  expect(await save(state,0)).toBe(true);
  expect(await issue(h)).toBeNull(); // Snapshot assertion alone is not proof.
  await db.query('INSERT INTO bookmark_collection_verified_bindings VALUES($1,$2,$3,$4,$5,$6)',['123','c1','personal','agent-c1',verifiedAt,'fixture-proof']);
  expect(await issue(h,'c2')).toBeNull();
  expect(await issue(h,'c1','999')).toBeNull();
  expect(await issue(h)).toMatchObject({issued:true,collectionId:'c1',agentId:'agent-c1',expiresInHours:24});
  const scoped=await read(h) as {items:{id:string,evidence:{text:string}[]}[]};
  expect(scoped.items.map(i=>i.id).sort()).toEqual(['own-note','shared']);
  expect(scoped.items[0].evidence.map(e=>e.text).sort()).toEqual(['OWN','PUBLIC']);
  expect(scoped.items[0]).toMatchObject({coverage:{text:true,images:false,video:false,transcript:false}});
  expect(JSON.stringify(scoped)).not.toContain('SECRET');
  expect(scoped).not.toHaveProperty('snapshot');
  expect(scoped).not.toHaveProperty('memories');
  expect(await read(h,'c2')).toBeNull();
  expect(await issue(h2)).toMatchObject({issued:true});
  expect(await read(h)).toBeNull();
  const disconnected={...state,collections:[{...state.collections[0],connected:false},state.collections[1]]};
  expect(await save(disconnected,1)).toBe(true);
  expect(await read(h2)).toBeNull();
  expect(await save(state,2)).toBe(true);
  expect(await read(h2)).toBeNull(); // Reconnect cannot resurrect grants.
  expect(await issue(h3)).toMatchObject({issued:true});
  await db.query("UPDATE bookmark_collection_verified_bindings SET proof_id='new-proof' WHERE collection_id='c1'");
  expect(await read(h3)).toBeNull();
  expect(await issue(h4)).toMatchObject({issued:true});
  await db.exec("UPDATE bookmark_collection_read_grants SET expires_at=now()-interval '1 second'");
  expect(await read(h4)).toBeNull();
  expect(await issue(h5)).toMatchObject({issued:true});
  expect(await rpc('bookmark_collection_revoke_reads($1,$2)',['123','c1'])).toBe(1);
  expect(await read(h5)).toBeNull();
  expect(await issue(h6)).toMatchObject({issued:true});
  await db.exec("DELETE FROM bookmark_pilot_x_connection WHERE id='owner'; INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123')");
  expect(await read(h6)).toBeNull();
  await db.exec('SET ROLE anon');
  await expect(db.query('SELECT * FROM bookmark_collection_read_grants')).rejects.toThrow(/permission denied/);
  await expect(read(h6)).rejects.toThrow(/permission denied/);
  await db.exec('RESET ROLE');
 } finally {await db.close();}
},30000);
