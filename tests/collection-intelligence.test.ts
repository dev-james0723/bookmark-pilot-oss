import { describe, expect, it } from 'vitest';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
import { applyCollectionMutation, searchCollections, collectionContext, selectCollectionResurfacing } from '../lib/collection-actions';

const imported = {
  schemaVersion: 1,
  collections: [{ id: 'ig-travel', name: '旅行與建築', platform: 'instagram', providerCollectionId: '42', sourceAccountId: 'owner' }],
  items: [{ id: 'source-1', platform: 'instagram', sourceUrl: 'https://www.instagram.com/p/ABC123/?utm_source=test',
    title: '木屋 Kyoto', text: '京都 wooden interior architecture', coverage: {text:true,images:false,video:false,transcript:false},
    evidence: [{id:'caption-1',kind:'caption',text:'京都 wooden interior architecture'}] }],
  memberships: [{ collectionId: 'ig-travel', itemId: 'source-1', active: true }],
};
function seed() { return applyCollectionMutation(emptyCollectionSnapshot(), {expectedRevision:0,action:'import_snapshot',payload:{data:imported}}, 'owner'); }
function act(state: ReturnType<typeof seed>, action: string, payload: Record<string,unknown>, role: 'owner'|'worker'='owner') {
  return applyCollectionMutation(state,{expectedRevision:state.revision,action,payload},role);
}
describe('collection intelligence trust and lifecycle',()=>{
  it('imports idempotently and preserves memberships without claiming enumeration, media or native agents',()=>{
    const s=seed(); const next=act(s,'import_snapshot',{data:imported});
    expect(next.items).toHaveLength(1); expect(next.memberships).toHaveLength(1);
    expect(next.coverage.enumeration).toBe('partial');
    expect(next.collections[0].nativeAgentBinding.status).toBe('not_requested');
    expect(next.items[0].coverage.video).toBe(false);
    expect(next.memories).toHaveLength(0);
  });
  it('retains independent capture and searchability, with evidence-backed fuzzy CJK search',()=>{
    const s=seed(); const result=searchCollections(s,'京都 木');
    expect(result.mode).toBe('lexical_fuzzy'); expect(result.results[0].itemId).toBe(s.items[0].id);
    expect(result.results[0].evidenceIds).toContain('caption-1');
    expect(s.items[0].coverage.images).toBe(false);
    expect(searchCollections(s,'unrelated galactic submarine').results).toHaveLength(0);
  });
  it('does not import verified bindings or confirmed preferences from source JSON',()=>{
    const data=structuredClone(imported);
    Object.assign(data.collections[0],{nativeAgentBinding:{status:'verified',agentId:'fake'},connected:true});
    const s=applyCollectionMutation(emptyCollectionSnapshot(),{expectedRevision:0,action:'import_snapshot',payload:{data}},'owner');
    expect(s.collections[0].connected).toBe(false);
    expect(s.collections[0].nativeAgentBinding.agentId).toBeUndefined();
  });
  it('blocks worker access to owner policy and confirmation actions',()=>{
    const s=seed();
    expect(()=>act(s,'update_collection',{id:'ig-travel',patch:{privacyScope:'selected',authorizedWorkspaces:['Engineering']}},'worker')).toThrow(/forbidden/);
    expect(()=>act(s,'memory',{collectionId:'ig-travel',text:'James identifies as X',sourceIds:[s.items[0].id],status:'confirmed'},'worker')).toThrow();
  });
  it('rejects stale state, foreign references and unsafe source URLs',()=>{
    const s=seed();
    expect(()=>applyCollectionMutation(s,{expectedRevision:0,action:'request_agent',payload:{collectionId:'ig-travel'}},'owner')).toThrow(/revision-conflict/);
    expect(()=>act(s,'create_artifact',{collectionId:'ig-travel',kind:'prompt',title:'bad',body:'x',sourceIds:['missing'],provenance:'extracted'})).toThrow(/source/);
    expect(()=>act(s,'capture_item',{collectionId:'ig-travel',url:'javascript:alert(1)',text:'x',platform:'web'})).toThrow();
  });
  it('requires native roster proof and truly different identities for readback',()=>{
    const s=act(seed(),'request_agent',{collectionId:'ig-travel'});
    expect(s.collections[0].nativeAgentBinding.status).toBe('pending');
    const receipt={collectionId:'ig-travel',stage:'native_binding',status:'ok',sourceRevision:s.revision,evidence:{}};
    expect(()=>act(s,'worker_receipt',{receipt,nativeAgentBinding:{status:'verified',agentId:'a',workspaceId:'w'}},'worker')).toThrow(/proof/);
    expect(()=>act(s,'worker_receipt',{receipt:{...receipt,evidence:{workspaceVerified:true,workspaceName:'James Personal Life',workspaceId:'w',agentReadback:true,agentId:'a',method:'native_mcp_list_agents'}},nativeAgentBinding:{status:'verified',agentId:'a',workspaceId:'w'}},'worker')).toThrow(/trusted|proof|forbidden/);
    expect(s.collections[0].nativeAgentBinding.status).toBe('pending');
    expect(()=>act(s,'readback',{receipt:{collectionId:'ig-travel',stage:'readback',status:'ok',sourceRevision:s.revision,readerAgentId:'a',writerAgentId:'a',evidence:{}}},'worker')).toThrow(/independent/);
  });
  it('propagates correction revisions, invalidates dependent artifacts and removes retracted memory from context',()=>{
    let s=seed();
    s=act(s,'memory',{collectionId:'ig-travel',text:'An observation',sourceIds:[s.items[0].id],status:'uncertain'},'worker');
    s=act(s,'create_artifact',{collectionId:'ig-travel',kind:'overview',title:'Draft',body:'An observation',sourceIds:[s.items[0].id],provenance:'generated'});
    s=act(s,'correct_memory',{id:s.memories[0].id,text:'Saved for research only',status:'retracted'});
    expect(s.memories[0].revision).toBe(s.revision);
    expect(s.artifacts[0].stale).toBe(true);
    expect(collectionContext(s,'ig-travel').memories).toHaveLength(0);
    expect(s.receipts.some(r=>r.stage==='memory_sync'&&r.status==='pending')).toBe(true);
  });
  it('replays worker outputs once across stale retries',()=>{
    let s=seed(); const request={expectedRevision:s.revision,action:'memory',payload:{collectionId:'ig-travel',text:'Evidence says wooden interior',sourceIds:[s.items[0].id],status:'observed',idempotencyKey:'job-123'}};
    s=applyCollectionMutation(s,request,'worker');
    expect(applyCollectionMutation(s,request,'worker')).toEqual(s);
    expect(s.memories).toHaveLength(1);
  });
  it('restores rules as a new version and retains prior history',()=>{
    let s=act(seed(),'save_rule',{collectionId:'ig-travel',instruction:'Keep lighting',examples:[]});
    const original=s.rules[0].id;
    s=act(s,'save_rule',{collectionId:'ig-travel',instruction:'Keep materials',examples:[]});
    s=act(s,'restore_rule',{id:original});
    expect(s.rules.filter(r=>r.active)).toHaveLength(1);
    expect(s.rules.find(r=>r.active)?.version).toBe(3);
    expect(s.rules.find(r=>r.active)?.instruction).toBe('Keep lighting');
  });
  it('leaves original folders unchanged when saving views and honours never resurfacing',()=>{
    let s=seed(); const membership=structuredClone(s.memberships);
    s=act(s,'save_view',{name:'Architecture',query:'wood',collectionIds:['ig-travel']});
    expect(s.memberships).toEqual(membership);
    s=act(s,'update_collection',{id:'ig-travel',patch:{resurfaceMode:'occasional'}});
    expect(selectCollectionResurfacing(s)).toHaveLength(1);
    s=act(s,'feedback',{collectionId:'ig-travel',itemId:s.items[0].id,value:'never'});
    expect(selectCollectionResurfacing(s)).toHaveLength(0);
  });
  it('does not grant Engineering access to personal contexts',()=>{
    const s=seed();
    expect(()=>collectionContext(s,'ig-travel','Engineering')).toThrow(/scope/);
    expect(collectionContext(s,'ig-travel','James Personal Life').collection.id).toBe('ig-travel');
  });
  it('quotes evidence in an overview but never fabricates verification or contradictions',()=>{
    const s=act(seed(),'build_overview',{collectionId:'ig-travel'});
    expect(s.artifacts[0].status).toBe('draft');
    expect(s.artifacts[0].sourceIds).toEqual([s.items[0].id]);
    expect(s.artifacts[0].body).toContain('not verified');
    expect(s.receipts.some(r=>r.stage==='verification'&&r.status==='ok')).toBe(false);
  });
});

it('keeps distinct URL-less captures separate and never exposes another collection note',()=>{
  let s=applyCollectionMutation(emptyCollectionSnapshot(),{expectedRevision:0,action:'create_collection',payload:{name:'Shared',platform:'note'}},'owner');
  const shared=s.collections[0].id;
  s=act(s,'update_collection',{id:shared,patch:{privacyScope:'selected',authorizedWorkspaces:['Engineering']}});
  s=act(s,'create_collection',{name:'Private',platform:'note'});const priv=s.collections[1].id;
  s=act(s,'capture_item',{collectionId:shared,platform:'note',text:'SHARED_NOTE',title:'Shared title'});
  s=act(s,'capture_item',{collectionId:priv,platform:'note',text:'PRIVATE_NOTE',title:'Private title'});
  expect(s.items).toHaveLength(2);
  const context=collectionContext(s,shared,'Engineering');
  expect(JSON.stringify(context)).not.toContain('PRIVATE_NOTE');
  expect(JSON.stringify(context)).not.toContain('Private title');
});
it('scopes same-source annotations, preserves source metadata and invalidates cross-collection dependencies',()=>{
  let s=seed();
  s=act(s,'create_collection',{name:'Shared',platform:'instagram'});const shared=s.collections[1].id;
  s=act(s,'update_collection',{id:'ig-travel',patch:{privacyScope:'selected',authorizedWorkspaces:['Engineering']}});
  s=act(s,'update_collection',{id:shared,patch:{privacyScope:'selected',authorizedWorkspaces:['Engineering']}});
  s=act(s,'import_snapshot',{data:{schemaVersion:1,collections:[s.collections[1]],items:imported.items,memberships:[{collectionId:shared,itemId:'source-1',active:true}]}});
  s=act(s,'capture_item',{collectionId:'ig-travel',platform:'instagram',url:imported.items[0].sourceUrl,note:'PRIVATE_OWNER_NOTE'});
  expect(s.items[0].text).toBe(imported.items[0].text);
  expect(JSON.stringify(collectionContext(s,shared,'Engineering'))).not.toContain('PRIVATE_OWNER_NOTE');
  const source=s.items[0].id;
  s=act(s,'memory',{collectionId:'ig-travel',text:'first observation',sourceIds:[source],status:'uncertain'},'worker');
  s=act(s,'memory',{collectionId:shared,text:'copied inference',sourceIds:[source],status:'uncertain'},'worker');
  s=act(s,'correct_memory',{id:s.memories[0].id,text:'Do not infer preference',status:'confirmed'});
  expect(collectionContext(s,shared,'Engineering').memories).toHaveLength(0);
});

it('does not leak private notes or foreign collection titles in scoped search',()=>{
  let s=seed();
  s=act(s,'create_collection',{name:'SecretNeverExposedCollection',platform:'instagram'});
  const restricted=s.collections[1].id;
  s=act(s,'import_snapshot',{data:{
    schemaVersion:1,collections:[s.collections[1]],items:imported.items,
    memberships:[{collectionId:restricted,itemId:'source-1',active:true}],
  }});
  s=act(s,'capture_item',{collectionId:restricted,platform:'instagram',
    url:imported.items[0].sourceUrl,note:'PRIVATE_SAPPHIRE_OWL_TOKEN'});
  const scope=['ig-travel'];
  expect(searchCollections(s,'PRIVATE_SAPPHIRE_OWL_TOKEN',scope).results).toHaveLength(0);
  expect(searchCollections(s,'SecretNeverExposedCollection',scope).results).toHaveLength(0);
  expect(searchCollections(s,'Kyoto',scope).results).toHaveLength(1);
});

it('builds a bounded and honest source overview for large collections',()=>{
  const start=seed();
  const original=start.items[0];
  const items=Array.from({length:2050},(_,index)=>({
    ...original,id:'source'+index,sourceId:'source'+index,
    sourceUrl:'https://www.instagram.com/p/Src'+index+'/',
    title:'A captured title '+index,
  }));
  const s={...start,items,memberships:items.map(item=>({
    collectionId:'ig-travel',itemId:item.id,active:true,
  }))};
  const result=act(s,'build_overview',{collectionId:'ig-travel'});
  const artifact=result.artifacts.at(-1);
  expect(artifact?.status).toBe('draft');
  expect(artifact?.sourceIds.length).toBeLessThanOrEqual(2000);
  expect(artifact?.body).toContain('2050');
  expect(artifact?.body).toContain('not verified');
});

it('does not treat worker self-assertions as verified AC binding or Shared Brain readback',()=>{
  const s=act(seed(),'request_agent',{collectionId:'ig-travel'});
  const claimed={collectionId:'ig-travel',stage:'native_binding',status:'ok',sourceRevision:s.revision,
    evidence:{workspaceVerified:true,workspaceName:'James Personal Life',workspaceId:'personal',
      agentReadback:true,agentId:'fictional',method:'native_mcp_list_agents'}};
  expect(()=>act(s,'worker_receipt',{receipt:claimed,
    nativeAgentBinding:{status:'verified',agentId:'fictional',workspaceId:'personal'}},'worker')
  ).toThrow(/trusted|proof|forbidden/);
  expect(s.collections[0].nativeAgentBinding.status).toBe('pending');
  expect(()=>act(s,'readback',{receipt:{collectionId:'ig-travel',stage:'readback',status:'ok',
    sourceRevision:s.revision,writerAgentId:'writer',readerAgentId:'reader',
    evidence:{nativeAgentReadback:true,retrievedSourceRevision:s.revision,sourceIds:[s.items[0].id]}}},'worker')
  ).toThrow(/trusted|proof|forbidden/);
});

it('does not mix equal imported note IDs across private collections',()=>{
  let s=applyCollectionMutation(emptyCollectionSnapshot(),{expectedRevision:0,action:'import_snapshot',payload:{
    data:{schemaVersion:1,collections:[{id:'one',platform:'note',name:'One'},{id:'two',platform:'note',name:'Two'}],items:[],memberships:[]}}},'owner');
  s=act(s,'import_snapshot',{data:{schemaVersion:1,collections:[{id:'one',platform:'note',name:'One'}],
    items:[{id:'note-1',platform:'note',title:'ONE_PRIVATE_TITLE',text:'ONE_PRIVATE_BODY',evidence:[{kind:'owner_note',text:'ONE_PRIVATE_BODY'}]}],
    memberships:[{collectionId:'one',itemId:'note-1',active:true}]}});
  s=act(s,'import_snapshot',{data:{schemaVersion:1,collections:[{id:'two',platform:'note',name:'Two'}],
    items:[{id:'note-1',platform:'note',title:'TWO_PRIVATE_TITLE',text:'TWO_PRIVATE_BODY',evidence:[{kind:'owner_note',text:'TWO_PRIVATE_BODY'}]}],
    memberships:[{collectionId:'two',itemId:'note-1',active:true}]}});
  const first=JSON.stringify(collectionContext(s,'one'));
  const second=JSON.stringify(collectionContext(s,'two'));
  expect(first).toContain('ONE_PRIVATE_BODY');
  expect(first).not.toContain('TWO_PRIVATE_BODY');
  expect(first).not.toContain('TWO_PRIVATE_TITLE');
  expect(second).toContain('TWO_PRIVATE_BODY');
  expect(second).not.toContain('ONE_PRIVATE_BODY');
  expect(s.items).toHaveLength(2);
});

it('invalidates private derived artifacts when their destination becomes shared',()=>{
  let s=seed();
  s=act(s,'create_collection',{name:'Other personal collection',platform:'instagram'});
  const other=s.collections[1].id;
  const source=s.items[0].id;
  s=act(s,'create_artifact',{collectionId:other,kind:'notes',title:'private derived',
    body:'SENSITIVE_DERIVED_CONTENT',sourceIds:[source]});
  expect(s.artifacts[0].stale).toBe(false);
  s=act(s,'update_collection',{id:other,patch:{
    privacyScope:'selected',authorizedWorkspaces:['Engineering'],
  }});
  expect(s.artifacts[0].stale).toBe(true);
  expect(s.receipts.some(r=>r.stage==='memory_sync'&&r.status==='pending'&&r.collectionId===other)).toBe(true);
});

it('does not reuse a renamed owner topic identity when a new topic has the old name',()=>{
  let s=act(seed(),'create_collection',{name:'Monday',platform:'note'});
  const old=s.collections.find(c=>c.name==='Monday')!;
  s=act(s,'update_collection',{id:old.id,patch:{name:'Tuesday'}});
  s=act(s,'create_collection',{name:'Monday',platform:'note'});
  const restored=s.collections.filter(c=>c.name==='Monday');
  expect(restored).toHaveLength(1);
  expect(restored[0].id).not.toBe(old.id);
  expect(s.collections.some(c=>c.id===old.id&&c.name==='Tuesday')).toBe(true);
});
it('never persists raw worker credentials hidden in nested receipt evidence',()=>{
  const s=seed();
  const next=act(s,'worker_receipt',{receipt:{collectionId:'ig-travel',stage:'capture',status:'pending',
    sourceRevision:s.revision,evidence:{detail:{accessToken:'PRIVATE_TOKEN_VALUE',bearer:'PRIVATE_BEARER_VALUE'},
    summary:'Captured partial text',apiKey:'PRIVATE_API_VALUE'}}},'worker');
  const encoded=JSON.stringify(next.receipts.at(-1));
  expect(encoded).not.toContain('PRIVATE_TOKEN_VALUE');
  expect(encoded).not.toContain('PRIVATE_BEARER_VALUE');
  expect(encoded).not.toContain('PRIVATE_API_VALUE');
  expect(encoded).toContain('Captured partial text');
});
it('does not deduplicate private local notes by their associated article URL',()=>{
  let s=seed();const shared=s.collections[0].id;
  s=act(s,'update_collection',{id:shared,patch:{privacyScope:'selected',authorizedWorkspaces:['Engineering']}});
  s=act(s,'create_collection',{name:'Private notes',platform:'note'});const priv=s.collections[1].id;
  const url='https://example.com/article';
  s=act(s,'capture_item',{collectionId:shared,platform:'note',url,text:'SHARED_ANNOTATION'});
  s=act(s,'capture_item',{collectionId:priv,platform:'note',url,text:'PRIVATE_ANNOTATION'});
  expect(s.items.filter(i=>i.platform==='note')).toHaveLength(2);
  expect(JSON.stringify(collectionContext(s,shared,'Engineering'))).not.toContain('PRIVATE_ANNOTATION');
});

it('invalidates derived knowledge on material source changes, but not an identical retry or an owner-confirmed preference',()=>{
  let s=seed();const item=s.items[0].id;
  s=act(s,'memory',{collectionId:'ig-travel',text:'Tentative reading',sourceIds:[item],status:'uncertain'},'worker');
  s=act(s,'memory',{collectionId:'ig-travel',text:'Confirmed reason',sourceIds:[item],status:'observed'},'worker');
  s=act(s,'correct_memory',{id:s.memories[1].id,text:'My own reason',status:'confirmed'});
  s=act(s,'memory',{collectionId:'ig-travel',text:'New tentative reading',sourceIds:[item],status:'uncertain'},'worker');
  s=act(s,'create_artifact',{collectionId:'ig-travel',kind:'prompt',title:'Derived',body:'Source based',sourceIds:[item],provenance:'generated'});
  s=act(s,'import_snapshot',{data:imported});
  expect(s.artifacts[0].stale).toBe(false);
  const changed=structuredClone(imported);changed.items[0].text='Updated caption from original source';
  s=act(s,'import_snapshot',{data:changed});
  expect(s.artifacts[0].stale).toBe(true);
  expect(s.memories[2].stale).toBe(true);
  expect(s.memories[1].stale).toBe(false);
  expect(collectionContext(s,'ig-travel').memories.map(m=>m.id)).toEqual([s.memories[1].id]);
});

it('reads owner local sources in their own collection and redacts any cross-origin membership',()=>{
  let s=seed();s=act(s,'create_collection',{name:'Private notes',platform:'note'});
  const privateId=s.collections[1].id;
  s=act(s,'capture_item',{collectionId:privateId,platform:'note',title:'SECRET_PRIVATE_TITLE',text:'SECRET_PRIVATE_BODY'});
  const item=s.items.find(i=>i.platform==='note')!;
  expect(collectionContext(s,privateId).items[0].text).toBe('SECRET_PRIVATE_BODY');
  // Legacy or damaged persisted membership must not widen a private local origin.
  s.memberships.push({collectionId:'ig-travel',itemId:item.id,active:true});
  expect(JSON.stringify(collectionContext(s,'ig-travel'))).not.toContain('SECRET_PRIVATE_BODY');
  expect(searchCollections(s,'SECRET_PRIVATE_BODY',['ig-travel']).results).toHaveLength(0);
  expect(searchCollections(s,'SECRET_PRIVATE_BODY',[privateId]).results).toHaveLength(1);
});

it('prioritizes explicit useful and elapsed later feedback over passive saves',()=>{
  let s=seed();const item=s.items[0];
  s=act(s,'update_collection',{id:'ig-travel',patch:{resurfaceMode:'occasional'}});
  const now=Date.parse('2026-11-29T00:00:00Z');
  s.items=[...Array.from({length:4},(_,i)=>({...item,id:'p'+i,capturedAt:'2026-11-28T00:00:00Z'})),{...item,capturedAt:'2026-11-01T00:00:00Z'}];
  s.memberships=s.items.map(i=>({collectionId:'ig-travel',itemId:i.id,active:true}));
  s.feedback=[{id:'later',collectionId:'ig-travel',itemId:item.id,value:'later',createdAt:'2026-11-20T00:00:00Z'},
    {id:'useful',collectionId:'ig-travel',itemId:'p0',value:'useful',createdAt:'2026-11-28T00:00:00Z'},
    {id:'old',collectionId:'ig-travel',itemId:'p0',value:'never',createdAt:'2026-11-10T00:00:00Z'}];
  expect(selectCollectionResurfacing(s,now).map(x=>x.itemId).slice(0,2)).toEqual(['p0',item.id]);
  s.collections[0].resurfaceMode='important';
  expect(selectCollectionResurfacing(s,now).map(x=>x.itemId)).toEqual(['p0']);
});

it('preserves original save time separately from the capture timestamp without inventing media coverage',()=>{
  const data=structuredClone(imported);
  Object.assign(data.items[0],{sourceSavedAt:'2024-01-01T00:00:00Z',capturedAt:'2026-11-29T00:00:00Z'});
  const s=act(seed(),'import_snapshot',{data});
  expect(s.items[0].sourceSavedAt).toBe('2024-01-01T00:00:00Z');
  expect(s.items[0].coverage.video).toBe(false);
});
