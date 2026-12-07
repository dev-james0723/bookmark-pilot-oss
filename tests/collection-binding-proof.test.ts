import { generateKeyPairSync,sign } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect,it } from 'vitest';
import { verifiedBindingProof } from '../supabase/functions/bookmark-pilot-store/collection-binding-proof';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';

it('accepts only fresh signatures pinned to the owner and actual workspace',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const other=generateKeyPairSync('ed25519');
 const publicKeyRaw=publicKey.export({format:'jwk'}).x!;
 const time=Date.now();
 const timestamp=new Date(Math.floor(time/1000)*1000).toISOString().replace('.000','');
 const base={v:1,ownerId:'123',collectionId:'c1',workspaceId:'personal',agentId:'agent-1',expectedRevision:1,verifiedAt:timestamp,proofId:'a'.repeat(64)};
 const payload=JSON.stringify(base);
 const signature=sign(null,Buffer.from(payload),privateKey).toString('base64url');
 const config={publicKey:publicKeyRaw,workspaceId:'personal'};
 expect(await verifiedBindingProof(payload,signature,'123',config,time)).toEqual(base);
 expect(await verifiedBindingProof(payload,signature,'999',config,time)).toBeNull();
 expect(await verifiedBindingProof(payload,signature,'123',{...config,workspaceId:'engineering'},time)).toBeNull();
 expect(await verifiedBindingProof(payload,signature,'123',{...config,publicKey:other.publicKey.export({format:'jwk'}).x},time)).toBeNull();
 expect(await verifiedBindingProof(payload,signature,'123',{},time)).toBeNull();
 expect(await verifiedBindingProof(JSON.stringify({...base,agentId:'forged'}),signature,'123',config,time)).toBeNull();
 expect(await verifiedBindingProof(payload,signature,'123',config,time+301000)).toBeNull();
 expect(await verifiedBindingProof(payload,signature,'123',config,time-31000)).toBeNull();
 const extra=JSON.stringify({...base,unexpected:true});
 expect(await verifiedBindingProof(extra,sign(null,Buffer.from(extra),privateKey).toString('base64url'),'123',config,time)).toBeNull();
});
it('atomically verifies a pending native binding, refuses replay, stale revisions, disconnected collections and duplicate agent identity',async()=>{
 const db=new PGlite();
 try{
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text); INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123');");
  for(const file of ['202611260001_collection_intelligence.sql','202611290001_collection_scoped_read.sql','202611290002_collection_verified_binding.sql'])
   await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  const rpc=async(sql:string,args:unknown[]) => (await db.query<{result:unknown}>('SELECT '+sql+' AS result',args)).rows[0].result;
  const c=(id:string,connected=true)=>({id,name:id,platform:'instagram',connected,privacyScope:'personal',authorizedWorkspaces:[],nativeAgentBinding:{status:'pending'}});
  const s={...emptyCollectionSnapshot(),revision:1,collections:[c('c1'),c('c2'),c('c3',false)]};
  expect(await rpc('bookmark_collection_compare_set($1,$2,$3)',['123',0,JSON.stringify(s)])).toBe(true);
  const now=new Date(Math.floor(Date.now()/1000)*1000).toISOString().replace('.000','');
  const bind=(collection:string,agent:string,revision:number,proof='a'.repeat(64),owner='123',date=now)=>rpc('bookmark_collection_record_verified_binding($1,$2,$3,$4,$5,$6,$7)',[owner,collection,'personal',agent,revision,date,proof]);
  expect(await bind('c1','agent-1',1,'a'.repeat(64),'999')).toBeNull();
  expect(await bind('c1','agent-1',1,'a'.repeat(64),'123','2020-01-01T00:00:00Z')).toBeNull();
  expect(await bind('c3','agent-3',1)).toBeNull();
  expect(await bind('c1','agent-1',1)).toMatchObject({verified:true,revision:2,collectionId:'c1',agentId:'agent-1'});
  expect(await bind('c1','agent-1',1)).toBeNull();
  expect(await bind('c1','agent-2',2,'b'.repeat(64))).toBeNull();
  expect(await bind('c2','agent-1',2,'b'.repeat(64))).toBeNull();
  expect(await bind('c2','agent-2',2,'a'.repeat(64))).toBeNull();
  expect(await bind('c2','agent-2',2,'b'.repeat(64))).toMatchObject({revision:3});
  const issue=await rpc('bookmark_collection_issue_read($1,$2,$3)',['123','c1','c'.repeat(64)]);
  expect(issue).toMatchObject({issued:true,agentId:'agent-1'});
  const read=await rpc('bookmark_collection_read_scoped($1,$2)',['c'.repeat(64),'c1']);
  expect(read).toMatchObject({scope:'collection_read',collectionId:'c1',agentId:'agent-1',revision:3});
  const stored=(await db.query<{snapshot:{collections:{nativeAgentBinding:{status:string}}[],receipts:unknown[]}}>('SELECT snapshot FROM bookmark_collection_state')).rows[0].snapshot;
  expect(stored.collections[0].nativeAgentBinding.status).toBe('verified');
  expect(stored.receipts).toHaveLength(2);
  await db.exec('SET ROLE anon');
  await expect(bind('c3','agent-3',3,'d'.repeat(64))).rejects.toThrow(/permission denied/);
  await db.exec('RESET ROLE');
 }finally{await db.close();}
},30000);
