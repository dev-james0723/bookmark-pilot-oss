import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect,it } from 'vitest';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
it('allows only scoped source-bound drafts, exact prompt evidence, current revisions and idempotent writes',async()=>{
 const db=new PGlite();
 try{
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text); INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123');");
  for(const file of ['202611260001_collection_intelligence.sql','202611290001_collection_scoped_read.sql','202611290002_collection_verified_binding.sql','202611290003_collection_worker_proposals.sql'])
   await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  const rpc=async(sql:string,args:unknown[]) => (await db.query<{result:unknown}>('SELECT '+sql+' AS result',args)).rows[0].result;
  const now=new Date(Math.floor(Date.now()/1000)*1000).toISOString().replace('.000','');
  const collection=(id:string)=>({id,name:id,purpose:'',outcome:'',platform:'instagram',connected:true,privacyScope:'personal',authorizedWorkspaces:[],nativeAgentBinding:{status:'pending'}});
  const state={...emptyCollectionSnapshot(),revision:1,collections:[collection('c1'),collection('c2')],
    items:[{id:'one',platform:'instagram',text:'original caption',evidence:[{id:'p',kind:'original_prompt',text:'A blue sky'},{id:'private',kind:'caption',collectionId:'c2',text:'FOREIGN'}]},
    {id:'two',platform:'instagram',text:'secret',evidence:[]}],
    memberships:[{collectionId:'c1',itemId:'one',active:true},{collectionId:'c2',itemId:'two',active:true}],
    rules:[{id:'rule1',collectionId:'c1',instruction:'Current rule',active:true,version:1,examples:[]},
    {id:'rule2',collectionId:'c2',instruction:'SECRET_RULE',active:true,version:1,examples:[]}],
    memories:[{id:'old',collectionId:'c1',sourceIds:['one'],text:'RETRACTED_SECRET',status:'retracted',revision:1},
      {id:'foreign',collectionId:'c1',sourceIds:['two'],text:'FOREIGN_MEMORY',status:'confirmed',revision:1},
      {id:'confirmed',collectionId:'c1',sourceIds:['one'],text:'Owner correction',status:'confirmed',revision:1}]};
  expect(await rpc('bookmark_collection_compare_set($1,$2,$3)',['123',0,JSON.stringify(state)])).toBe(true);
  expect(await rpc('bookmark_collection_record_verified_binding($1,$2,$3,$4,$5,$6,$7)',['123','c1','personal','agent-1',1,now,'a'.repeat(64)])).toMatchObject({revision:2});
  const read='b'.repeat(64),worker='c'.repeat(64);
  const issue=(h:string,kind:string)=>rpc(kind+'($1,$2,$3)',['123','c1',h]);
  const propose=(h:string,rev:number,key:string,payload:unknown,c='c1')=>rpc('bookmark_collection_propose($1,$2,$3,$4,$5)',[h,c,rev,key,JSON.stringify(payload)]);
  const prompt={sourceId:'one',kind:'prompt',title:'Original',body:'A blue sky',provenance:'extracted'};
  const memory={sourceId:'one',kind:'observation',title:'Observation',body:'The source uses blue tones.',provenance:'generated'};
  expect(await issue(read,'bookmark_collection_issue_read')).toMatchObject({issued:true});
  expect(await propose(read,2,'r1',[prompt])).toBeNull();
  expect(await rpc('bookmark_collection_worker_context($1,$2)',[read,'c1'])).toBeNull();
  expect(await issue(worker,'bookmark_collection_issue_worker')).toMatchObject({scope:'collection_worker'});
  const context=await rpc('bookmark_collection_worker_context($1,$2)',[worker,'c1']);
  expect(context).toMatchObject({scope:'collection_worker',collectionId:'c1',derivedContentAvailable:true});
  const serialized=JSON.stringify(context);
  expect(serialized).toContain('Owner correction');expect(serialized).toContain('Current rule');
  for(const forbidden of ['SECRET_RULE','FOREIGN_MEMORY','RETRACTED_SECRET','FOREIGN'])expect(serialized).not.toContain(forbidden);
  expect(await propose(worker,2,'foreign',[{...prompt,sourceId:'two'}])).toBeNull();
  expect(await propose(worker,2,'other-scope',[prompt],'c2')).toBeNull();
  expect(await propose(worker,2,'hallucinated',[{...prompt,body:'invented prompt'}])).toBeNull();
  expect(await propose(worker,2,'foreign-caption',[{...prompt,body:'FOREIGN'}])).toBeNull();
  expect(await propose(worker,2,'confirm',[{...memory,status:'confirmed'}])).toBeNull();
  expect(await propose(worker,1,'stale',[prompt])).toBeNull();
  expect(await propose(worker,2,'job-1',[prompt,memory])).toMatchObject({accepted:true,replayed:false,revision:3});
  expect(await propose(worker,2,'job-1',[prompt,memory])).toMatchObject({accepted:true,replayed:true,revision:3});
  expect(await propose(worker,3,'job-1',[prompt])).toBeNull();
  const stored=(await db.query<{snapshot:{artifacts:unknown[],memories:unknown[]}}>('SELECT snapshot FROM bookmark_collection_state')).rows[0].snapshot;
  expect(stored.artifacts).toHaveLength(1);expect(stored.artifacts[0]).toMatchObject({provenance:'extracted',status:'draft',sourceIds:['one']});
  expect(stored.memories).toHaveLength(4);expect(stored.memories.at(-1)).toMatchObject({status:'uncertain',sourceIds:['one']});
  expect((await db.query('SELECT payload_hash FROM bookmark_collection_proposal_requests')).rows).toHaveLength(1);
  expect(await rpc('bookmark_collection_revoke_reads($1,$2)',['123','c1'])).toBe(1);
  expect(await propose(worker,3,'after-revoke',[prompt])).toBeNull();
  expect(await rpc('bookmark_collection_worker_context($1,$2)',[worker,'c1'])).toBeNull();
  await db.exec('SET ROLE anon');
  await expect(propose(worker,3,'anonymous',[prompt])).rejects.toThrow(/permission denied/);
 }finally{await db.close();}
},30000);
