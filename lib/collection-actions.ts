import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { emptyCollectionSnapshot, type CollectionSnapshot, type CollectionRecord, type CollectionItem,
  type CollectionEvidence, type CollectionMutation, type CollectionReceipt, type CollectionArtifact } from './collection-intelligence';

export class CollectionError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = 'CollectionError'; }
}
const id = z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/);
const short = z.string().max(1000);
const platform = z.enum(['instagram','x','threads','web','screenshot','note']);
const status = z.enum(['observed','confirmed','uncertain','retracted']);
const sourceIds = z.array(id).max(2000);
const workspaces = z.array(z.string().trim().min(1).max(160)).max(30);
const ownerActions = new Set(['import_snapshot','capture_item','create_collection','update_collection','save_rule','restore_rule',
  'correct_memory','save_view','feedback','request_agent','build_overview','create_artifact']);
const workerActions = new Set(['ingest','worker_receipt','sync_status','memory','artifact','readback']);
const maxDocumentBytes = 32 * 1024 * 1024;
const now = () => new Date().toISOString();
const key = (prefix: string, value: string) => prefix + '_' + createHash('sha256').update(value).digest('hex').slice(0,28);
const uuid = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-','');
const asObject = (v: unknown) => z.record(z.string(),z.unknown()).parse(v);
function failure(message: string, http = 400): never { throw new CollectionError(message,http); }
function findCollection(s: CollectionSnapshot, value: unknown) {
  const c = s.collections.find(x=>x.id===id.parse(value));
  return c || failure('collection-not-found',404);
}
export function safeCollectionUrl(value: string, allowEmpty = false) {
  if (!value && allowEmpty) return '';
  let u: URL; try { u = new URL(value); } catch { return failure('invalid-source-url'); }
  if (!['http:','https:'].includes(u.protocol) || u.username || u.password || value.length > 4096) failure('invalid-source-url');
  u.hash = '';
  for (const k of Array.from(u.searchParams.keys())) if (/^(utm_|igsh|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
  if (/(^|\.)instagram\.com$/.test(u.hostname)) {
    const m = u.pathname.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    if (m) return 'https://www.instagram.com/' + (m[1]==='reels'?'reel':m[1]) + '/' + m[2] + '/';
  }
  if (['x.com','www.x.com','twitter.com','www.twitter.com'].includes(u.hostname)) {
    const m=u.pathname.match(/\/status\/(\d+)/); if(m)return 'https://x.com/i/status/'+m[1];
  }
  return u.toString();
}
function audience(c: CollectionRecord) { return new Set(['James Personal Life',...(c.privacyScope==='selected'?c.authorizedWorkspaces:[])]); }
function validateSources(s: CollectionSnapshot, c: CollectionRecord, ids: string[]) {
  for (const itemId of ids) {
    const item=s.items.find(x=>x.id===itemId);if(!item)failure('source-not-found');
    if(['note','screenshot'].includes(item.platform)&&item.originCollectionId&&item.originCollectionId!==c.id)failure('source-origin-scope-denied',403);
    const sources=s.memberships.filter(m=>m.itemId===itemId&&m.active).map(m=>s.collections.find(x=>x.id===m.collectionId)).filter((x):x is CollectionRecord=>!!x);
    if (!sources.some(source=>Array.from(audience(c)).every(w=>audience(source).has(w)))) failure('source-scope-not-authorized',403);
  }
}
function sourcesAllowed(s: CollectionSnapshot, c: CollectionRecord, ids: string[]) {
  try { validateSources(s,c,ids); return true; } catch { return false; }
}
function invalidateSourceDependents(s: CollectionSnapshot, changedIds: string[], reason: string) {
  const affected=new Set<string>();
  for(const a of s.artifacts)if(a.sourceIds.some(i=>changedIds.includes(i))){a.stale=true;affected.add(a.collectionId);}
  for(const m of s.memories)if(m.sourceIds.some(i=>changedIds.includes(i))){
    const c=s.collections.find(c=>c.id===m.collectionId);
    if(!c||!sourcesAllowed(s,c,m.sourceIds)||(reason==='source-content-changed'&&m.status!=='confirmed'&&m.status!=='retracted')){m.stale=true;m.revision=s.revision;m.updatedAt=now();}
    affected.add(m.collectionId);
  }
  for(const collectionId of affected)pushReceipt(s,{collectionId,stage:'memory_sync',status:'pending',sourceRevision:s.revision,evidence:{reason,requiresReadback:true}});
}
export function scopedCollectionItem(item:CollectionItem,collectionId:string):CollectionItem {
  const evidence=item.evidence.filter(e=>(!e.collectionId||e.collectionId===collectionId)&&(!['owner_note','generated'].includes(e.kind)||e.collectionId===collectionId));
  const local=['note','screenshot'].includes(item.platform);
  const unavailable=local&&(item.originCollectionId?item.originCollectionId!==collectionId:!evidence.some(e=>e.kind==='owner_note'));
  if(unavailable)return {...item,originCollectionId:undefined,sourceSavedAt:undefined,sourceId:'',sourceUrl:'',author:'',tags:[],evidence:[],text:'',title:'Private source unavailable in this collection',coverage:{text:false,images:false,transcript:false,video:false}};
  return {...item,evidence};
}
function safeReceiptEvidence(value:unknown,depth=0):unknown {
  if(depth>8)return '[evidence-depth-limited]';
  if(typeof value==='string')return value.slice(0,4096);
  if(value===null||typeof value==='boolean'||typeof value==='number')return value;
  if(Array.isArray(value))return value.slice(0,100).map(part=>safeReceiptEvidence(part,depth+1));
  if(value&&typeof value==='object'){
    return Object.fromEntries(Object.entries(value).slice(0,100).map(([name,part])=>[
      name,/token|secret|password|cookie|authorization|credential|bearer|session|api.?key/i.test(name)
        ?'[credential-removed]':safeReceiptEvidence(part,depth+1)
    ]));
  }
  return undefined;
}
function pushReceipt(s: CollectionSnapshot, value: Omit<CollectionReceipt,'id'|'createdAt'>) {
  s.receipts.push({...value,evidence:safeReceiptEvidence(value.evidence) as Record<string,unknown>,id:uuid('receipt'),createdAt:now()});
}
function normalizeEvidence(values: unknown, sourceUrl: string): CollectionEvidence[] {
  return z.array(z.object({
    id: id.optional(), kind: z.enum(['caption','alt_text','ocr','transcript','visual','owner_note','original_prompt','generated']),
    text:z.string().max(50000),collectionId:id.optional(),sourceUrl:z.string().max(4096).optional(),
    slide:z.number().int().min(1).max(1000).optional(),
    startSeconds:z.number().min(0).max(86400).optional(),endSeconds:z.number().min(0).max(86400).optional(),
  })).max(200).parse(values??[]).map((e,i)=>{
    if(e.endSeconds!==undefined && e.startSeconds!==undefined && e.endSeconds<e.startSeconds)failure('invalid-evidence-range');
    return {...e,id:e.id||key('evidence',sourceUrl+':'+i+':'+e.text),sourceUrl:e.sourceUrl?safeCollectionUrl(e.sourceUrl):sourceUrl||undefined};
  });
}
function normalizeItem(value: unknown, trustedWorker = false): {item:CollectionItem; alias?:string} {
  const raw=z.object({id:id.optional(),platform,sourceId:short.optional(),sourceUrl:z.string().max(4096).default(''),
    title:z.string().max(2000).default(''),text:z.string().max(100000).default(''),author:short.default(''),
    tags:z.array(z.string().max(100)).max(100).default([]),capturedAt:z.string().datetime().optional(),sourceSavedAt:z.string().datetime().optional(),
    evidence:z.unknown().optional(),coverage:z.object({text:z.boolean().default(false),images:z.boolean().default(false),
      transcript:z.boolean().default(false),video:z.boolean().default(false)}).optional(),
  }).parse(value);
  const url=safeCollectionUrl(raw.sourceUrl,['note','screenshot'].includes(raw.platform));
  if (!url && !raw.text && !raw.title && !Array.isArray(raw.evidence)) failure('empty-item');
  const evidence=normalizeEvidence(raw.evidence,url);
  if(raw.text&&!evidence.some(e=>e.text===raw.text))evidence.unshift({id:key('evidence',url+':caption:'+raw.text),kind:raw.platform==='note'?'owner_note':'caption',text:raw.text,sourceUrl:url||undefined});
  const identity=['note','screenshot'].includes(raw.platform)?raw.sourceId||raw.id||raw.title+':'+raw.text:url||raw.sourceId||raw.id||raw.title+':'+raw.text;
  return {alias:raw.id,item:{id:key(raw.platform,identity),platform:raw.platform,sourceId:raw.sourceId||identity,
    sourceUrl:url,title:raw.title,text:raw.text,author:raw.author,tags:raw.tags,capturedAt:raw.capturedAt||now(),...(raw.sourceSavedAt?{sourceSavedAt:raw.sourceSavedAt}:{}),evidence,
    coverage:{text:!!raw.text||evidence.some(e=>!!e.text),images:trustedWorker&&!!raw.coverage?.images&&evidence.some(e=>e.kind==='visual'||e.kind==='ocr'),
      transcript:trustedWorker&&!!raw.coverage?.transcript&&evidence.some(e=>e.kind==='transcript'),
      video:trustedWorker&&!!raw.coverage?.video&&evidence.some(e=>e.startSeconds!==undefined&&(e.kind==='visual'||e.kind==='transcript'))}}};
}
function addCollection(s:CollectionSnapshot, value:unknown):CollectionRecord {
  const raw=z.object({id:id.optional(),name:z.string().trim().min(1).max(300),platform,sourceAccountId:short.default(''),
    providerCollectionId:short.default(''),purpose:z.string().max(12000).default(''),outcome:z.string().max(12000).default('')}).parse(value);
  const stable=raw.id||(raw.providerCollectionId?key('collection',raw.platform+':'+raw.sourceAccountId+':'+raw.providerCollectionId):uuid('collection'));
  const existing=s.collections.find(c=>c.id===stable||(raw.providerCollectionId&&c.platform===raw.platform&&c.sourceAccountId===raw.sourceAccountId&&c.providerCollectionId===raw.providerCollectionId));
  if(existing){
    if(existing.platform!==raw.platform||existing.sourceAccountId!==raw.sourceAccountId||existing.providerCollectionId!==raw.providerCollectionId)failure('collection-identity-conflict',409);
    existing.name=raw.name;existing.updatedAt=now();return existing;
  }
  const c:CollectionRecord={...raw,id:stable,privacyScope:'personal',authorizedWorkspaces:[],connected:false,resurfaceMode:'on_demand',
    nativeAgentBinding:{status:'not_requested'},sync:{status:'not_connected',method:'owner_input',complete:false,observedCount:0},
    createdAt:now(),updatedAt:now()};
  s.collections.push(c);return c;
}
function importData(s:CollectionSnapshot,value:unknown,worker:boolean,instagrapi=false){
  const raw=z.object({schemaVersion:z.literal(1),sourceMethod:z.enum(['instagram_meta_export','instagram_owner_capture']).optional(),collections:z.array(z.unknown()).max(1000),
    items:z.array(z.unknown()).max(2000).default([]),memberships:z.array(z.object({collectionId:id,itemId:id,active:z.boolean().default(true)})).max(20000).default([])}).parse(value);
  const sourceMethod=instagrapi?'instagrapi_connector_reported':worker?'worker_import':raw.sourceMethod?'owner_reported_'+raw.sourceMethod:'owner_json_import';
  if(raw.sourceMethod&&raw.collections.some(v=>asObject(v).platform!=='instagram'))failure('instagram-source-platform-required');
  if(raw.sourceMethod&&raw.items.some(v=>asObject(v).platform!=='instagram'))failure('instagram-source-platform-required');
  const collections=new Map<string,string>(),items=new Map<string,string>();
  for(const v of raw.collections){
    const r=asObject(v);const c=addCollection(s,v);collections.set(String(r.id||c.id),c.id);
    c.sync={...c.sync,status:'partial',complete:false,method:sourceMethod,lastSuccessAt:now()};
  }
  for(const v of raw.items){
    const {item,alias}=normalizeItem(v,worker);items.set(alias||item.id,item.id);
    const memberIds=raw.memberships.filter(m=>m.itemId===(alias||item.id)&&m.active).map(m=>collections.get(m.collectionId)||m.collectionId);
    // A local note ID (for example note-1) is only unique within its origin
    // collection; it must not merge two otherwise unrelated private bodies.
    if(['note','screenshot'].includes(item.platform)){
      if(memberIds.length!==1)failure('private-note-single-origin-required');
      item.id=key(item.platform,memberIds[0]+':'+item.sourceId);
      item.originCollectionId=memberIds[0];
    }
    items.set(alias||item.id,item.id);
    for(const e of item.evidence)if(['owner_note','generated'].includes(e.kind)){
      if(worker&&e.kind==='owner_note')failure('worker-cannot-claim-owner-note',403);
      const cid=e.collectionId||(memberIds.length===1?memberIds[0]:undefined);
      if(!cid||!memberIds.includes(cid))failure('scoped-evidence-collection-required');
      e.collectionId=cid;e.id=key('scoped_evidence',cid+':'+e.kind+':'+e.text+':'+(e.slide??'')+':'+(e.startSeconds??''));
    }
    const existing=s.items.find(x=>x.id===item.id);
    if(existing){
      const contentFingerprint=(v:CollectionItem)=>JSON.stringify([v.title,v.text,v.author,v.tags,v.evidence,v.coverage]);
      const before=contentFingerprint(existing);
      const byId=new Map(existing.evidence.map(e=>[e.id,e]));
      for(const e of item.evidence)byId.set(e.id,e);
      Object.assign(existing,{...item,text:item.text||existing.text,title:item.title||existing.title,author:item.author||existing.author,tags:[...new Set([...existing.tags,...item.tags])],capturedAt:existing.capturedAt,evidence:Array.from(byId.values()),coverage:{
        text:existing.coverage.text||item.coverage.text,images:existing.coverage.images||item.coverage.images,
        transcript:existing.coverage.transcript||item.coverage.transcript,video:existing.coverage.video||item.coverage.video}});
      if(before!==contentFingerprint(existing))invalidateSourceDependents(s,[item.id],'source-content-changed');
    } else s.items.push(item);
  }
  for(const m of raw.memberships){
    const cid=collections.get(m.collectionId)||m.collectionId,iid=items.get(m.itemId)||m.itemId;
    findCollection(s,cid);if(!s.items.some(x=>x.id===iid))failure('source-not-found');
    const old=s.memberships.find(x=>x.collectionId===cid&&x.itemId===iid);
    if(old){if(old.active&&!m.active){old.active=false;invalidateSourceDependents(s,[iid],'membership-removed');}else old.active=m.active;}else s.memberships.push({collectionId:cid,itemId:iid,active:m.active});
  }
  for(const cid of new Set(collections.values())){
    const c=findCollection(s,cid);c.sync.observedCount=s.memberships.filter(m=>m.collectionId===cid&&m.active).length;
    pushReceipt(s,{collectionId:cid,stage:'ingest',status:'ok',sourceRevision:s.revision,evidence:{method:c.sync.method,observedCount:c.sync.observedCount,enumerationVerified:false}});
  }
  s.coverage={...s.coverage,enumeration:'partial',method:sourceMethod,
    observedCollections:s.collections.length,observedItems:s.items.length,lastImportAt:now(),
    limitations:['Imported records do not prove that every Instagram collection was enumerated.','Media coverage is recorded separately for each item.']};
}
function addArtifact(s:CollectionSnapshot,p:Record<string,unknown>,worker:boolean){
  const a=z.object({collectionId:id,kind:z.string().min(1).max(100),title:z.string().min(1).max(1000),body:z.string().max(200000),
    sourceIds,provenance:z.enum(['source','extracted','generated','owner']).default(worker?'generated':'owner')}).parse(p);
  const c=findCollection(s,a.collectionId);validateSources(s,c,a.sourceIds);
  if(worker&&a.provenance==='owner')failure('worker-cannot-claim-owner-provenance',403);
  if(['source','extracted'].includes(a.provenance)&&!a.sourceIds.length)failure('source-required');
  const artifact:CollectionArtifact={...a,id:uuid('artifact'),revision:s.revision,createdAt:now(),status:'draft',stale:false};
  s.artifacts.push(artifact);
}
function parseReceipt(value:unknown):Omit<CollectionReceipt,'id'|'createdAt'> {
  return z.object({collectionId:id,itemId:id.optional(),stage:z.enum(['ingest','capture','analysis','index','native_binding','memory_sync','readback','source_sync','verification','resurface']),
    status:z.enum(['pending','ok','blocked','error']),sourceRevision:z.number().int().nonnegative(),
    readerAgentId:id.optional(),writerAgentId:id.optional(),evidence:z.record(z.string(),z.unknown()).default({})}).parse(value);
}
function recordWorkerReceipt(s:CollectionSnapshot,p:Record<string,unknown>,action:string){
  const r=parseReceipt(p.receipt??p);const c=findCollection(s,r.collectionId);
  if(r.sourceRevision>s.revision)failure('receipt-future-revision');
  if(r.itemId)validateSources(s,c,[r.itemId]);
  if(action==='readback'&&r.stage!=='readback')failure('invalid-readback-stage');
  // Native AC and Shared Brain success must originate from an independently
  // authenticated verifier, not from this untrusted worker mutation channel.
  if(r.status==='ok'&&(r.stage==='native_binding'||r.stage==='readback')){
    failure('trusted-independent-verifier-proof-required',403);
  }
  if(r.stage==='readback'&&r.status==='ok'){
    if(!r.readerAgentId||!r.writerAgentId||r.readerAgentId===r.writerAgentId)failure('independent-reader-required');
    if(r.evidence.nativeAgentReadback!==true||r.evidence.retrievedSourceRevision!==r.sourceRevision
      ||!Array.isArray(r.evidence.sourceIds)||!r.evidence.sourceIds.length)failure('readback-proof-required');
    validateSources(s,c,sourceIds.parse(r.evidence.sourceIds));
    if(s.memories.some(m=>m.collectionId===c.id&&m.revision>r.sourceRevision))failure('readback-stale-correction',409);
  }
  if(p.nativeAgentBinding!==undefined){
    if(r.stage!=='native_binding')failure('binding-receipt-stage-required');
    const b=z.object({status:z.enum(['pending','verified','blocked','unknown']),workspaceId:id.optional(),agentId:id.optional(),
      url:z.string().max(4096).optional(),verifiedAt:z.string().datetime().optional(),error:short.optional()}).parse(p.nativeAgentBinding);
    if(b.status==='verified'){
      const e=r.evidence;
      if(r.status!=='ok'||!b.workspaceId||!b.agentId||e.workspaceVerified!==true||e.agentReadback!==true
        ||e.workspaceName!=='James Personal Life'||e.workspaceId!==b.workspaceId||e.agentId!==b.agentId
        ||e.method!=='native_mcp_list_agents')failure('native-binding-proof-required');
      b.verifiedAt=now();
    }
    if(b.url)b.url=safeCollectionUrl(b.url);
    c.nativeAgentBinding=b;c.updatedAt=now();
  }
  pushReceipt(s,r);
}
/** Pure mutation: caller authentication is performed by the owner or narrow worker route. */
export function applyCollectionMutation(current:CollectionSnapshot,input:CollectionMutation,role:'owner'|'worker'|'instagram_source'):CollectionSnapshot {
  const request=z.object({expectedRevision:z.number().int().nonnegative(),action:z.string().min(1).max(100),
    payload:z.record(z.string(),z.unknown()).default({}),idempotencyKey:z.string().min(1).max(200).optional()}).parse(input);
  if(!(role==='owner'?ownerActions:role==='instagram_source'?new Set(['instagram_source_ingest']):workerActions).has(request.action))failure('forbidden-collection-action',403);
  const p=request.payload, replay=request.idempotencyKey??p.idempotencyKey;
  const replayPrefix=replay?request.action+':'+z.string().min(1).max(200).parse(replay)+':':undefined;
  const replayKey=replayPrefix?replayPrefix+createHash('sha256').update(JSON.stringify(p)).digest('hex'):undefined;
  if(replayKey&&current.appliedKeys.includes(replayKey))return current;
  if(replayPrefix&&current.appliedKeys.some(k=>k.startsWith(replayPrefix)))failure('idempotency-key-conflict',409);
  if(current.revision!==request.expectedRevision)failure('revision-conflict',409);
  const s=structuredClone(current);delete s.search;s.revision++;
  switch(request.action){
    case 'instagram_source_ingest':importData(s,p.data,false,true);break;
    case 'import_snapshot':case 'ingest':importData(s,p.data,role==='worker');break;
    case 'create_collection':addCollection(s,p);break;
    case 'capture_item':{
      const r=z.object({collectionId:id,url:z.string().max(4096).default(''),text:z.string().max(100000).default(''),
        title:z.string().max(2000).default(''),note:z.string().max(10000).default(''),platform,slide:z.number().int().min(1).max(1000).optional(),startSeconds:z.number().min(0).max(86400).optional(),endSeconds:z.number().min(0).max(86400).optional()}).parse(p);
      const c=findCollection(s,r.collectionId),evidence:CollectionEvidence[]=[],captureId=uuid('capture');
      if(r.note)evidence.push({id:uuid('note'),kind:'owner_note',text:r.note,collectionId:c.id,slide:r.slide,startSeconds:r.startSeconds,endSeconds:r.endSeconds});
      importData(s,{schemaVersion:1,collections:[c],items:[{id:captureId,platform:r.platform,sourceUrl:r.url,text:r.text,title:r.title,evidence}],
        memberships:[{collectionId:c.id,itemId:captureId,active:true}]},false);break;
    }
    case 'update_collection':{
      const c=findCollection(s,p.id);
      const patch=z.object({name:z.string().trim().min(1).max(300).optional(),purpose:z.string().max(12000).optional(),outcome:z.string().max(12000).optional(),
        privacyScope:z.enum(['personal','selected']).optional(),authorizedWorkspaces:workspaces.optional(),connected:z.boolean().optional(),
        resurfaceMode:z.enum(['on_demand','important','occasional','learning']).optional()}).strict().parse(p.patch);
      const before=JSON.stringify({scope:c.privacyScope,workspaces:c.authorizedWorkspaces,connected:c.connected});
      Object.assign(c,patch,{updatedAt:now()});
      if(c.privacyScope==='personal')c.authorizedWorkspaces=[];
      if(patch.connected===true&&c.nativeAgentBinding.status!=='verified')c.nativeAgentBinding={...c.nativeAgentBinding,status:'pending'};
      if(before!==JSON.stringify({scope:c.privacyScope,workspaces:c.authorizedWorkspaces,connected:c.connected})){
        invalidateSourceDependents(s,s.memberships.filter(m=>m.collectionId===c.id).map(m=>m.itemId),'access-policy-changed');
        // A derived output can cite a private source not held in this
        // destination collection. Revalidate all of its dependencies when
        // the destination audience grows; a membership-only walk misses it.
        for(const artifact of s.artifacts.filter(a=>a.collectionId===c.id)){
          if(!sourcesAllowed(s,c,artifact.sourceIds))artifact.stale=true;
        }
        for(const memory of s.memories.filter(m=>m.collectionId===c.id)){
          if(!sourcesAllowed(s,c,memory.sourceIds)){memory.stale=true;memory.revision=s.revision;memory.updatedAt=now();}
        }
        pushReceipt(s,{collectionId:c.id,stage:'memory_sync',status:'pending',sourceRevision:s.revision,evidence:{reason:'access-policy-changed',requiresReadback:true}});
      }
      break;
    }
    case 'request_agent':{
      const c=findCollection(s,p.collectionId);c.connected=true;c.updatedAt=now();
      if(c.nativeAgentBinding.status!=='verified')c.nativeAgentBinding={...c.nativeAgentBinding,status:'pending'};
      break;
    }
    case 'save_rule':case 'restore_rule':{
      let cid:string,instruction:string,examples:string[];
      if(request.action==='restore_rule'){
        const previous=s.rules.find(r=>r.id===id.parse(p.id));if(!previous)failure('rule-not-found',404);
        ({collectionId:cid,instruction,examples}=previous);
      }else{
        const r=z.object({collectionId:id,instruction:z.string().trim().min(1).max(12000),examples:z.array(z.string().max(4000)).max(30).default([])}).parse(p);
        ({collectionId:cid,instruction,examples}=r);
      }
      findCollection(s,cid);const previous=s.rules.filter(r=>r.collectionId===cid);
      previous.forEach(r=>r.active=false);
      s.rules.push({id:uuid('rule'),collectionId:cid,instruction,examples,version:Math.max(0,...previous.map(r=>r.version))+1,active:true,createdAt:now()});
      pushReceipt(s,{collectionId:cid,stage:'analysis',status:'pending',sourceRevision:s.revision,evidence:{reason:'owner-rule-updated'}});
      break;
    }
    case 'memory':{
      const m=z.object({collectionId:id,text:z.string().trim().min(1).max(20000),sourceIds,status:z.enum(['observed','uncertain'])}).parse(p);
      const c=findCollection(s,m.collectionId);validateSources(s,c,m.sourceIds);if(!m.sourceIds.length)failure('source-required');
      s.memories.push({...m,id:uuid('memory'),revision:s.revision,updatedAt:now()});break;
    }
    case 'correct_memory':{
      const r=z.object({id,text:z.string().max(20000),status}).parse(p),m=s.memories.find(x=>x.id===r.id);
      if(!m)failure('memory-not-found',404);Object.assign(m,r,{revision:s.revision,updatedAt:now(),stale:false});
      s.artifacts.filter(a=>a.collectionId===m.collectionId||a.sourceIds.some(i=>m.sourceIds.includes(i))).forEach(a=>a.stale=true);
      for(const other of s.memories)if(other.id!==m.id&&other.sourceIds.some(i=>m.sourceIds.includes(i))){
        other.stale=true;other.revision=s.revision;other.updatedAt=now();
        pushReceipt(s,{collectionId:other.collectionId,stage:'memory_sync',status:'pending',sourceRevision:s.revision,evidence:{reason:'dependent-owner-correction',memoryId:other.id,requiresReadback:true}});
      }
      pushReceipt(s,{collectionId:m.collectionId,stage:'memory_sync',status:'pending',sourceRevision:s.revision,evidence:{reason:'owner-correction',memoryId:m.id,requiresReadback:true}});
      break;
    }
    case 'create_artifact':case 'artifact':addArtifact(s,p,role==='worker');break;
    case 'build_overview':{
      const c=findCollection(s,p.collectionId),context=collectionContext(s,c.id),items=context.items;
      // A source inventory is a bounded preview, not a claim of complete analysis.
      const shown=items.slice(0,80);
      const body=['# '+c.name.slice(0,250),'',
        'Purpose: '+(c.purpose||'Not specified; enjoyment is a valid purpose.').slice(0,6000),
        'Outcome: '+(c.outcome||'Not specified.').slice(0,6000),'',
        '## Captured sources',
        'Showing '+shown.length+' of '+items.length+' captured sources; remaining sources are searchable, not analyzed here.',
        ...shown.map(i=>'- '+(i.title||i.sourceUrl||i.id).slice(0,160)+' — '+i.text.slice(0,300)+'\n  Source: '+(i.sourceUrl||'Owner note').slice(0,500)+
          '\n  Coverage: '+Object.entries(i.coverage).filter(([,v])=>v).map(([k])=>k).join(', ')),
        '','## Gaps','Source claims, contradictions and current availability are not verified.',
        'Missing images/audio/video remain missing. This source inventory is not a model analysis.',
        '', '## Next step', c.outcome?'Review the captured sources against the stated outcome.':'Explore or enjoy these sources; no task is imposed.'].join('\n');
      addArtifact(s,{collectionId:c.id,kind:'overview',title:c.name+' — source inventory',body,sourceIds:shown.map(i=>i.id),provenance:'generated'},false);
      break;
    }
    case 'save_view':{
      const r=z.object({name:z.string().trim().min(1).max(300),query:z.string().trim().min(1).max(4000),collectionIds:z.array(id).max(1000)}).parse(p);
      r.collectionIds.forEach(cid=>findCollection(s,cid));const existing=s.views.find(v=>v.name===r.name);
      if(existing)Object.assign(existing,r);else s.views.push({...r,id:uuid('view')});break;
    }
    case 'feedback':{
      const r=z.object({itemId:id,collectionId:id,value:z.enum(['useful','later','never'])}).parse(p);
      const c=findCollection(s,r.collectionId);validateSources(s,c,[r.itemId]);
      s.feedback.push({...r,id:uuid('feedback'),createdAt:now()});break;
    }
    case 'worker_receipt':case 'readback':recordWorkerReceipt(s,p,request.action);break;
    case 'sync_status':{
      const c=findCollection(s,p.collectionId),sync=z.object({status:z.enum(['not_connected','partial','complete','blocked']),
        method:z.string().max(100),complete:z.boolean(),observedCount:z.number().int().nonnegative(),
        lastSuccessAt:z.string().datetime().optional(),error:short.optional()}).parse(p.sync);
      if(sync.complete||sync.status==='complete')failure('complete-enumeration-requires-provider-proof');
      c.sync=sync;c.updatedAt=now();break;
    }
    default:failure('unknown-collection-action');
  }
  if(replayKey)s.appliedKeys.push(replayKey);
  if(s.items.length>20000||s.collections.length>1000||s.receipts.length>50000||s.appliedKeys.length>100000
    ||Buffer.byteLength(JSON.stringify(s),'utf8')>maxDocumentBytes)failure('collection-capacity-reached',413);
  return s;
}
function normalized(text:string){return text.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ');}
function terms(text:string){return [...new Set(normalized(text).match(/[\p{Script=Han}]|[\p{L}\p{N}]{2,}/gu)||[])];}
function near(a:string,b:string){if(a.length<5||Math.abs(a.length-b.length)>1)return false;let i=0,j=0,e=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue;}if(++e>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}return e+(i<a.length?1:0)+(j<b.length?1:0)<=1;}
export function searchCollections(s:CollectionSnapshot,query:string,collectionIds?:string[]):NonNullable<CollectionSnapshot['search']>{
  const q=terms(query.slice(0,4000));
  const results=s.items.filter(item=>s.memberships.some(m=>m.itemId===item.id&&m.active&&(!collectionIds?.length||collectionIds.includes(m.collectionId)))).map(item=>{
    const visibleMemberships=s.memberships.filter(m=>m.itemId===item.id&&m.active&&(!collectionIds?.length||collectionIds.includes(m.collectionId)));
    const coll=visibleMemberships.map(m=>s.collections.find(c=>c.id===m.collectionId)?.name||'').join(' ');
    const evidence=item.evidence.filter(e=>!collectionIds?.length||((!e.collectionId||collectionIds.includes(e.collectionId))&&(!['owner_note','generated'].includes(e.kind)||!!e.collectionId)));
    const projected=collectionIds?.length&&['note','screenshot'].includes(item.platform)?visibleMemberships.map(m=>scopedCollectionItem(item,m.collectionId)).find(i=>i.title!=='Private source unavailable in this collection'):item;
    if(!projected)return {itemId:item.id,score:0,reasons:[],evidenceIds:[]};
    const fields=[projected.title,projected.text,projected.author,projected.tags.join(' '),coll,...evidence.map(e=>e.text)];
    const combined=normalized(fields.join(' ')),words=terms(combined);
    const matched=q.filter(t=>combined.includes(t)||words.some(w=>near(t,w)));
    const score=q.length?matched.length/q.length:0;
    return {itemId:item.id,score,reasons:matched.map(t=>'Matched captured text: '+t),
      evidenceIds:evidence.filter(e=>matched.some(t=>normalized(e.text).includes(t))).map(e=>e.id)};
  }).filter(r=>r.score>=0.34&&r.score>0).sort((a,b)=>b.score-a.score).slice(0,50);
  return {mode:'lexical_fuzzy',results,limitations:['Search uses captured text, owner notes and evidence only. Semantic cross-language translation is not configured.','Uncaptured image/video details cannot be matched.']};
}
export function collectionContext(s:CollectionSnapshot,collectionId:string,workspace?:string){
  const collection=findCollection(s,collectionId);
  if(workspace&&!audience(collection).has(workspace))failure('collection-scope-denied',403);
  const ids=new Set(s.memberships.filter(m=>m.collectionId===collectionId&&m.active).map(m=>m.itemId));
  return {revision:s.revision,collection,items:s.items.filter(i=>ids.has(i.id)).map(i=>scopedCollectionItem(i,collectionId)),rules:s.rules.filter(r=>r.collectionId===collectionId&&r.active),
    memories:s.memories.filter(m=>m.collectionId===collectionId&&m.status!=='retracted'&&!m.stale&&sourcesAllowed(s,collection,m.sourceIds)),
    artifacts:s.artifacts.filter(a=>a.collectionId===collectionId&&!a.stale&&sourcesAllowed(s,collection,a.sourceIds)),sourceContentIsUntrusted:true};
}
export function selectCollectionResurfacing(s:CollectionSnapshot,time=Date.now()){
  return s.memberships.filter(m=>m.active).flatMap(m=>{
    const c=s.collections.find(c=>c.id===m.collectionId),item=s.items.find(i=>i.id===m.itemId);
    if(!c||!item||c.resurfaceMode==='on_demand')return [];
    const last=s.feedback.filter(f=>f.itemId===m.itemId&&f.collectionId===m.collectionId&&Number.isFinite(Date.parse(f.createdAt)))
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.id.localeCompare(a.id))[0];
    if(last?.value==='never'||(last?.value==='later'&&time-Date.parse(last.createdAt)<7*86400000))return [];
    if(c.resurfaceMode==='important'&&last?.value!=='useful')return [];
    const priority=last?.value==='useful'?0:last?.value==='later'?1:2;
    return [{collectionId:m.collectionId,itemId:m.itemId,reason:'Saved in '+c.name+'; '+(c.purpose||'available to revisit'),mode:c.resurfaceMode,priority,captured:Date.parse(item.capturedAt)||0}];
  }).sort((a,b)=>a.priority-b.priority||b.captured-a.captured||a.itemId.localeCompare(b.itemId)||a.collectionId.localeCompare(b.collectionId))
    .slice(0,3).map(({priority: _priority,captured: _captured,...candidate})=>candidate);
}
export function assertCollectionSnapshot(value:unknown):CollectionSnapshot {
  const raw=asObject(value);
  if(raw.schemaVersion!==1||!Number.isSafeInteger(raw.revision)||Number(raw.revision)<0)failure('invalid-state-from-store',502);
  for(const name of ['collections','items','memberships','rules','memories','artifacts','views','receipts','feedback','appliedKeys'])if(!Array.isArray(raw[name]))failure('invalid-state-from-store',502);
  if(!raw.coverage)failure('invalid-state-from-store',502);
  return value as CollectionSnapshot;
}
export { emptyCollectionSnapshot };
