import { verifiedBindingProof } from './collection-binding-proof.ts';
import { z } from 'npm:zod@4';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
const ownerSchema=z.string().regex(/^[0-9]{1,25}$/),hashSchema=z.string().regex(/^[a-f0-9]{64}$/);
const actions=new Set(['collection_state_read','collection_state_cas','collection_token_issue','collection_token_revoke','collection_token_verify','collection_scoped_issue','collection_scoped_read','collection_binding_verify','collection_worker_issue','collection_worker_propose','collection_worker_context','collection_instagram_pair','collection_instagram_status','collection_instagram_revoke','collection_instagram_resolve','collection_instagram_cas']);
export async function handleCollectionState(db:SupabaseClient,body:Record<string,unknown>):Promise<Response|null>{
  if(typeof body.action!=='string'||!actions.has(body.action))return null;
  const check=<T>(r:{data:T;error:unknown})=>{if(r.error)throw new Error('collection-store-unavailable');return r.data;};
  const cidSchema=z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/);
  if(body.action==='collection_scoped_read'||body.action==='collection_worker_context'){
    if(body.owner_id!==undefined)return Response.json({error:'invalid-collection-credential'},{status:403});
    const hash=hashSchema.parse(body.token_hash),cid=cidSchema.parse(body.collection_id);
    const result=check(await db.rpc(body.action==='collection_worker_context'?'bookmark_collection_worker_context':'bookmark_collection_read_scoped',{p_hash:hash,p_collection:cid}));
    return result?Response.json(result):Response.json({error:'invalid-collection-token'},{status:403});
  }
  if(body.action==='collection_instagram_resolve'||body.action==='collection_instagram_cas'){
    const hash=hashSchema.parse(body.token_hash);
    if(body.action==='collection_instagram_resolve'){
      const result=check(await db.rpc('bookmark_instagram_resolve',{p_hash:hash}));
      return result?Response.json(result):Response.json({error:'instagram-source-grant-invalid'},{status:403});
    }
    const result=check(await db.rpc('bookmark_instagram_source_cas',{p_hash:hash,p_owner:ownerSchema.parse(body.source_owner_id),
      p_account:z.string().regex(/^[a-z0-9_.]{1,30}$/).parse(body.account),p_expected:z.number().int().nonnegative().parse(body.expected_revision),
      p_snapshot:body.snapshot??null}));
    return result?Response.json(result,{status:result.conflict===true?409:200}):Response.json({error:'instagram-source-grant-invalid'},{status:403});
  }
  if(body.action==='collection_worker_propose'){
    if(body.owner_id!==undefined)return Response.json({error:'invalid-collection-credential'},{status:403});
    const result=check(await db.rpc('bookmark_collection_propose',{
      p_hash:hashSchema.parse(body.token_hash),p_collection:cidSchema.parse(body.collection_id),
      p_expected:z.number().int().positive().parse(body.expected_revision),
      p_key:cidSchema.parse(body.request_key),p_payload:z.array(z.unknown()).min(1).max(16).parse(body.proposals)
    }));
    return result?Response.json(result):Response.json({error:'proposal-denied-or-conflict'},{status:403});
  }
  // No legacy bearer may reach the owner-wide state read or CAS.
  if(body.token_hash!==undefined)return Response.json({error:'collection-scoped-token-required'},{status:403});
  const owner=ownerSchema.parse(body.owner_id);
  const row=check(await db.from('bookmark_pilot_x_connection').select('user_id').eq('id','owner').maybeSingle());
  if(!row||row.user_id!==owner)return Response.json({error:'owner-required'},{status:403});
  if(body.action==='collection_instagram_pair'){
    const result=check(await db.rpc('bookmark_instagram_pair',{p_owner:owner,p_account:z.string().regex(/^[a-z0-9_.]{1,30}$/).parse(body.account),p_hash:hashSchema.parse(body.fingerprint)}));
    return result?Response.json(result):Response.json({error:'instagram-pairing-denied'},{status:403});
  }
  if(body.action==='collection_instagram_status'){
    const result=check(await db.rpc('bookmark_instagram_source_status',{p_owner:owner}));
    return Response.json(result??{paired:false});
  }
  if(body.action==='collection_instagram_revoke'){
    const result=check(await db.rpc('bookmark_instagram_revoke',{p_owner:owner}));
    return Response.json({revoked:result===true},{status:result===true?200:403});
  }
  if(body.action==='collection_token_verify'||body.action==='collection_token_issue')
    return Response.json({error:'collection-scoped-token-required'},{status:403});
  if(body.action==='collection_binding_verify'){
    const proof=await verifiedBindingProof(body.proof,body.signature,owner,{
      publicKey:Deno.env.get('COLLECTION_NATIVE_VERIFIER_PUBLIC_KEY'),
      workspaceId:Deno.env.get('COLLECTION_NATIVE_VERIFIER_WORKSPACE_ID')
    });
    if(!proof)return Response.json({error:'trusted-native-proof-required'},{status:403});
    const result=check(await db.rpc('bookmark_collection_record_verified_binding',{
      p_owner:owner,p_collection:proof.collectionId,p_workspace:proof.workspaceId,p_agent:proof.agentId,
      p_expected:proof.expectedRevision,p_verified_at:proof.verifiedAt,p_proof:proof.proofId
    }));
    return result?Response.json(result):Response.json({error:'binding-conflict-or-replay'},{status:409});
  }
  if(body.action==='collection_scoped_issue'||body.action==='collection_worker_issue'){
    const result=check(await db.rpc(body.action==='collection_worker_issue'?'bookmark_collection_issue_worker':'bookmark_collection_issue_read',{p_owner:owner,p_collection:cidSchema.parse(body.collection_id),p_hash:hashSchema.parse(body.new_token_hash)}));
    return result?Response.json(result):Response.json({error:'verified-native-binding-required'},{status:403});
  }
  if(body.action==='collection_state_read'){
    const row=check(await db.from('bookmark_collection_state').select('snapshot').eq('owner_id',owner).maybeSingle());
    return Response.json({snapshot:row?.snapshot??null});
  }
  if(body.action==='collection_state_cas'){
    const revision=z.number().int().nonnegative().parse(body.expected_revision);
    const snapshot=z.object({schemaVersion:z.literal(1),revision:z.number().int().positive(),
      collections:z.array(z.unknown()).max(1000),items:z.array(z.unknown()).max(20000),
      memberships:z.array(z.unknown()),rules:z.array(z.unknown()),memories:z.array(z.unknown()),
      artifacts:z.array(z.unknown()),views:z.array(z.unknown()),receipts:z.array(z.unknown()).max(50000),
      feedback:z.array(z.unknown()),coverage:z.record(z.string(),z.unknown()),appliedKeys:z.array(z.string()).max(100000)}).strict().parse(body.snapshot);
    if(snapshot.revision!==revision+1)return Response.json({error:'invalid-revision'},{status:400});
    if(new TextEncoder().encode(JSON.stringify(snapshot)).length>33554432)return Response.json({error:'collection-capacity-reached'},{status:413});
    const changed=check(await db.rpc('bookmark_collection_compare_set',{p_owner:owner,p_expected:revision,p_snapshot:snapshot}));
    return Response.json({saved:changed===true},{status:changed===true?200:409});
  }
  const revoked=check(await db.rpc('bookmark_collection_revoke_reads',{p_owner:owner,p_collection:body.collection_id==null?null:cidSchema.parse(body.collection_id)}));
  return Response.json({revoked});
}
