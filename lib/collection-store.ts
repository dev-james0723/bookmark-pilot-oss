import { createHash, randomBytes } from 'node:crypto';
import { CollectionError, applyCollectionMutation, assertCollectionSnapshot, emptyCollectionSnapshot } from './collection-actions';
import {applyInstagramSourcePage,instagramPairInput,instagramSourceTokenHash} from './instagram-source';
import type { CollectionMutation } from './collection-intelligence';
export type CollectionCredential={ownerId:string}|{tokenHash:string};
async function request(action:string,credential:CollectionCredential,payload:Record<string,unknown>={}){
  const url=process.env.SUPABASE_URL,secret=process.env.SUPABASE_SYNC_SECRET;
  if(!url||!secret)throw new CollectionError('collection-store-not-configured',503);
  let response:Response;
  try{response=await fetch(url+'/functions/v1/bookmark-pilot-store',{method:'POST',headers:{'Content-Type':'application/json','x-bookmark-sync-secret':secret},
    body:JSON.stringify({action,...('ownerId'in credential?{owner_id:credential.ownerId}:{token_hash:credential.tokenHash}),...payload}),
    cache:'no-store',signal:AbortSignal.timeout(25000)});}
  catch{throw new CollectionError('collection-store-unreachable',503);}
  const data:unknown=await response.json().catch(()=>null);
  if(!response.ok)throw new CollectionError(response.status===409?'revision-conflict':response.status===401?'invalid-collection-token':
    response.status===403?'owner-required':'collection-store-unavailable',response.status>=500?503:response.status);
  if(!data||typeof data!=='object'||Array.isArray(data))throw new CollectionError('collection-store-invalid-response',503);
  return data as Record<string,unknown>;
}
export async function readCollectionSnapshot(credential:CollectionCredential){
  if(!('ownerId' in credential))throw new CollectionError('owner-required',403);
  const data=await request('collection_state_read',credential);
  if(!Object.hasOwn(data,'snapshot'))throw new CollectionError('collection-store-invalid-response',503);
  return data.snapshot===null?emptyCollectionSnapshot():assertCollectionSnapshot(data.snapshot);
}
export async function mutateCollectionSnapshot(credential:CollectionCredential,mutation:CollectionMutation,role:'owner'|'worker'){
  const before=await readCollectionSnapshot(credential);
  const after=applyCollectionMutation(before,mutation,role);
  if(after===before)return before;
  const result=await request('collection_state_cas',credential,{expected_revision:before.revision,snapshot:after});
  if(result.saved!==true)throw new CollectionError('collection-store-save-unverified',503);
  return after;
}
export function collectionBearerHash(header:string|null){
  if(header&&/^Bearer bp_collection_[A-Za-z0-9_-]{43}$/.test(header))throw new CollectionError('collection-scoped-token-required',403);
  if(!header||!/^Bearer bp_collection_(read|worker)_[A-Za-z0-9_-]{43}$/.test(header))throw new CollectionError('collection-token-required',401);
  return createHash('sha256').update(header.slice(7)).digest('hex');
}
function collectionId(value:unknown):string{
  if(typeof value!=='string'||!/^[A-Za-z0-9_.-]{1,160}$/.test(value))throw new CollectionError('collection-id-required',400);
  return value;
}
export async function issueCollectionToken(ownerId:string,id:unknown,capability:'read'|'worker'='read'){
  const cid=collectionId(id);
  const token='bp_collection_'+capability+'_'+randomBytes(32).toString('base64url');
  const hash=createHash('sha256').update(token).digest('hex');
  const result=await request(capability==='worker'?'collection_worker_issue':'collection_scoped_issue',{ownerId},{new_token_hash:hash,collection_id:cid});
  if(result.issued!==true||result.collectionId!==cid)throw new CollectionError('collection-token-not-issued',403);
  return {token,scope:capability==='worker'?'collection_worker':'collection_read',collectionId:cid,workspaceId:result.workspaceId,agentId:result.agentId,expiresInHours:24};
}
export async function readScopedCollection(tokenHash:string,id:unknown,worker=false){
  const cid=collectionId(id);
  const result=await request(worker?'collection_worker_context':'collection_scoped_read',{tokenHash},{collection_id:cid});
  if(result.scope!==(worker?'collection_worker':'collection_read')||result.collectionId!==cid||!Array.isArray(result.items)||(worker&&(!Array.isArray(result.rules)||!Array.isArray(result.memories))))throw new CollectionError('collection-store-invalid-response',503);
  return result;
}
export async function revokeCollectionTokens(ownerId:string,id?:unknown){
  return request('collection_token_revoke',{ownerId},{collection_id:id===undefined?null:collectionId(id)});
}

export async function submitNativeBindingProof(ownerId:string,proof:unknown,signature:unknown){
  if(typeof proof!=='string'||proof.length>4096||typeof signature!=='string'||signature.length!==86)
    throw new CollectionError('invalid-native-proof',400);
  const result=await request('collection_binding_verify',{ownerId},{proof,signature});
  if(result.verified!==true||typeof result.collectionId!=='string'||!Number.isSafeInteger(result.revision))
    throw new CollectionError('binding-verification-unacknowledged',503);
  return {verified:true,collectionId:result.collectionId,workspaceId:result.workspaceId,agentId:result.agentId,revision:result.revision};
}

export async function proposeScopedCollection(header:string|null,id:unknown,body:unknown){
  if(!header||!/^Bearer bp_collection_worker_[A-Za-z0-9_-]{43}$/.test(header))
    throw new CollectionError('collection-read-only',403);
  const cid=collectionId(id);
  if(!body||typeof body!=='object'||Array.isArray(body))throw new CollectionError('invalid-proposal',400);
  const p=body as Record<string,unknown>;
  if(Object.keys(p).sort().join(',')!=='expectedRevision,proposals,requestKey'||
    !Number.isSafeInteger(p.expectedRevision)||Number(p.expectedRevision)<1||
    typeof p.requestKey!=='string'||!/^[A-Za-z0-9_.-]{1,160}$/.test(p.requestKey)||
    !Array.isArray(p.proposals)||p.proposals.length<1||p.proposals.length>16||
    Buffer.byteLength(JSON.stringify(p.proposals))>262144)throw new CollectionError('invalid-proposal',400);
  const result=await request('collection_worker_propose',{tokenHash:collectionBearerHash(header)},{
    collection_id:cid,expected_revision:p.expectedRevision,request_key:p.requestKey,proposals:p.proposals});
  if(result.accepted!==true||result.collectionId!==cid||!Number.isSafeInteger(result.revision))
    throw new CollectionError('proposal-unacknowledged',503);
  return {accepted:true,replayed:result.replayed===true,collectionId:cid,revision:result.revision};
}


export async function instagramSourceStatus(ownerId:string){
 return request('collection_instagram_status',{ownerId});
}
export async function pairInstagramSource(ownerId:string,input:unknown){
 const p=instagramPairInput(input);
 return request('collection_instagram_pair',{ownerId},p);
}
export async function revokeInstagramSource(ownerId:string){
 return request('collection_instagram_revoke',{ownerId});
}
async function resolveInstagram(header:string|null){
 const tokenHash=instagramSourceTokenHash(header);
 const result=await request('collection_instagram_resolve',{tokenHash});
 if(typeof result.ownerId!=='string'||!/^\d{1,25}$/.test(result.ownerId)||typeof result.account!=='string'||!/^[a-z0-9_.]{1,30}$/.test(result.account))
  throw new CollectionError('instagram-source-grant-invalid',403);
 return {tokenHash,ownerId:result.ownerId,account:result.account};
}
export async function instagramSourceProbe(header:string|null){
 const {account}=await resolveInstagram(header);
 return {paired:true,account,scope:'instagram_source'};
}
export async function ingestInstagramSourcePage(header:string|null,body:unknown){
 const {tokenHash,ownerId,account}=await resolveInstagram(header);
 const before=await readCollectionSnapshot({ownerId});
 const after=applyInstagramSourcePage(before,account,body);
 const result=await request('collection_instagram_cas',{tokenHash},{source_owner_id:ownerId,account,expected_revision:before.revision,snapshot:after===before?null:after});
 if(result.accepted!==true||!Number.isSafeInteger(result.revision))throw new CollectionError('instagram-source-write-unverified',503);
 return {accepted:true,revision:result.revision,replayed:result.replayed===true};
}
