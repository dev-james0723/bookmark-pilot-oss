// Private persistence only. These operations are never model tools.
import { z } from 'npm:zod@4';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { claimSchema, presentationSchema, uiStateSchema } from './agent-x-presentation.ts';
const runRowSchema=z.object({id:z.uuid(),thread_id:z.uuid(),trace_id:z.string(),status:z.string(),request_hash:z.string(),created_at:z.string(),started_at:z.string().nullable().optional(),error_code:z.string().nullable().optional()}).passthrough();
type AgentRunRow=z.infer<typeof runRowSchema>;
const parseRun=(data:unknown)=>data==null?null:runRowSchema.parse(data);

const uuid = z.uuid();
const eventSchema = z.object({ seq: z.number().int(), type: z.string().max(80), at: z.iso.datetime(),
  specialist: z.string().max(40).optional(), tool: z.string().max(80).optional(), outcome: z.string().max(80).optional(),
  evidenceIds: z.array(z.string().max(240)).max(20).optional(), durationMs: z.number().nonnegative().optional(),
  inputTokens: z.number().int().nonnegative().optional(), outputTokens: z.number().int().nonnegative().optional() }).strict();
const evidenceSchema=z.object({
  evidenceId: z.string().max(240), bookmarkId: z.string().max(160), title: z.string().max(180), excerpt: z.string().max(1200),
  sourceUrl: z.string().max(4000).optional(), startSeconds: z.number().optional(), endSeconds: z.number().optional(),
  whyRelevant: z.string().max(240), coverage: z.enum(['source','analysis','partial','key_moment','full','annotation']), origin: z.enum(['library','external']),
  author:z.string().max(240).optional(),publishedAt:z.string().nullable().optional(),firstSeenAt:z.string().optional(),observedAt:z.string().nullable().optional(),
  captureCoverage:z.string().max(80).optional(),contentHash:z.string().max(160).optional(),lastSyncSuccessAt:z.string().nullable().optional() }).strict();
export const answerSchema = z.object({ answer: z.string().max(26000), evidence:z.array(evidenceSchema).max(20),
  uiState:uiStateSchema.optional(),claims:z.array(claimSchema).max(12).optional(),presentation:presentationSchema(evidenceSchema).optional(),
  actions: z.array(z.object({ label: z.string().max(200), tool: z.enum(['action.create','decision.remember','watchedSource.create']),
    input: z.record(z.string(),z.unknown()), state: z.enum(['suggested','verified']), id: z.string().optional() }).strict()).max(8),
  run: z.object({ runId: uuid, traceId: z.string(), threadId: uuid.optional(), status: z.enum(['completed','needs_approval','unavailable','failed','cancelled']) }).strict(),
  mode: z.enum(['cloud','local-recall','retrieval-only']), route: z.object({ workload: z.string().max(40), provider: z.enum(['gateway','openai','scripted','local']),
    model: z.string().max(200).nullable(), reason: z.string().max(200), available: z.boolean(), blocker: z.string().max(80).optional() }).strict(),
  events: z.array(eventSchema).max(80), limitations: z.array(z.string().max(100)).max(12),
  library:z.object({loaded:z.number().int().nonnegative(),totalStored:z.number().int().nonnegative().nullable(),complete:z.boolean(),lastSuccessAt:z.string().nullable(),observedAt:z.string(),stale:z.boolean(),reason:z.string().max(100).optional()}).strict().optional(),
}).strict();
const mutationResult = z.union([
  z.object({ id: uuid, bookmark_id: z.string().nullable().optional(), action_type: z.string().optional(), target_project: z.string().nullable().optional(), notes: z.string().optional(), status: z.string().optional(), created_at: z.string().optional(), updated_at: z.string().optional() }).strip(),
  z.object({ id: uuid, bookmark_id: z.string().nullable().optional(), subject: z.string(), decision: z.string(), reason: z.string().optional(), created_at: z.string().optional() }).strip(),
  z.object({ source_type: z.string(), source_key: z.string() }).strict(),
]);
function checked<T>(result: { error?: unknown; data?: T }): T { if (result.error) throw new Error('agent-state-failed'); return result.data as T; }
export function terminalAnswer(status:string,answer:z.infer<typeof answerSchema>){
  if(!['cancelled','failed'].includes(status)||answer.run.status===status)return answer;
  return {...answer,answer:status==='cancelled'?'已取消。取消前的寫入請查看已驗證記錄。':'執行未完成。已發生的寫入請查看已驗證記錄。',run:{...answer.run,status:status as 'cancelled'|'failed'},evidence:[],claims:undefined,presentation:undefined,uiState:undefined,actions:answer.actions.filter(a=>a.state==='verified')};
}
export function runView(row: AgentRunRow, answer?: z.infer<typeof answerSchema>) { if(['queued','running'].includes(row.status))answer=undefined;else if(answer)answer=terminalAnswer(row.status,answer);return { id: row.id, threadId: row.thread_id, traceId: row.trace_id, status: row.status, startedAt: row.started_at, errorCode: row.error_code, answer }; }

export async function handleAgentXState(db: SupabaseClient, body: Record<string, unknown>): Promise<Response | null> {
  if (typeof body.action !== 'string' || !body.action.startsWith('agent_')) return null;
  const ownerId = z.string().min(1).max(160).parse(body.owner_id);
  const connection = z.object({user_id:z.string()}).nullable().parse(checked(await db.from('bookmark_pilot_x_connection').select('user_id').eq('id','owner').maybeSingle()));
  if (!connection || connection.user_id !== ownerId) return Response.json({ error: 'owner-required' }, { status: 403 });
  const ownedRun = async () => parseRun(checked(await db.from('bookmark_pilot_agent_runs').select('*').eq('id',uuid.parse(body.run_id)).eq('owner_id',ownerId).maybeSingle()));
  if (body.action === 'agent_prepare') {
    const turn = z.object({requestId:uuid,threadId:uuid.optional(),message:z.string().max(4000),context:z.array(z.object({type:z.string().max(40),id:z.string().max(160),label:z.string().max(180).optional()})).max(12),requestedSkill:z.string().max(40).optional()}).passthrough().parse(body.turn);
    const id = uuid.parse(turn?.requestId), threadId = uuid.parse(turn?.threadId || id);
    const traceId = z.string().regex(/^ax_[a-f0-9]{32}$/).parse(body.trace_id);
    const message = z.string().min(1).max(4000).parse(turn.message);
    if (JSON.stringify(turn).length > 18000) return Response.json({ error: 'turn-too-large' }, { status: 413 });
    const hashBytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(turn)));
    const hash = Array.from(new Uint8Array(hashBytes)).map(b=>b.toString(16).padStart(2,'0')).join('');
    const previous = parseRun(checked(await db.from('bookmark_pilot_agent_runs').select('*').eq('id',id).eq('owner_id',ownerId).maybeSingle()));
    if (previous) {
      if (previous.request_hash !== hash) return Response.json({ error: 'request-id-content-conflict' }, { status: 409 });
      return Response.json({ run: runView(previous) });
    }
    checked(await db.from('bookmark_pilot_agent_threads').upsert({ id: threadId, owner_id: ownerId, title: message.slice(0,180) }, { onConflict:'id', ignoreDuplicates:true }));
    const thread = checked(await db.from('bookmark_pilot_agent_threads').select('owner_id').eq('id',threadId).eq('owner_id',ownerId).maybeSingle());
    if (!thread) return Response.json({ error:'thread-not-found' },{status:404});
    const inserted = await db.from('bookmark_pilot_agent_runs').insert({ id, owner_id:ownerId, thread_id:threadId, request_id:id, request_hash:hash, trace_id:traceId }).select('*').single();
    if (inserted.error?.code === '23505') {
      const existing = parseRun(checked(await db.from('bookmark_pilot_agent_runs').select('*').eq('id',id).eq('owner_id',ownerId).maybeSingle()));
      if (existing?.request_hash === hash) return Response.json({ run:runView(existing) });
      return Response.json({ error:'thread-has-active-run' }, {status:409});
    }
    const row = runRowSchema.parse(checked(inserted));
    checked(await db.from('bookmark_pilot_agent_messages').upsert({ owner_id:ownerId, thread_id:threadId,run_id:id, role:'user',body:{ message,context:turn.context,requestedSkill:turn.requestedSkill } },{onConflict:'run_id,role',ignoreDuplicates:true}));
    return Response.json({ run:runView(row) });
  }
  if (body.action === 'agent_threads') {
    const rows = checked(await db.from('bookmark_pilot_agent_threads').select('id,title,updated_at').eq('owner_id',ownerId).is('archived_at',null).order('updated_at',{ascending:false}).limit(30));
    return Response.json({ threads: rows });
  }
  if (body.action === 'agent_history') {
    const rows = z.array(z.object({role:z.string(),body:z.object({message:z.string().optional(),answer:z.string().optional()}).passthrough()})).parse(checked(await db.from('bookmark_pilot_agent_messages').select('role,body').eq('owner_id',ownerId).eq('thread_id',uuid.parse(body.thread_id)).order('created_at',{ascending:false}).limit(8)));
    const ids=rows.flatMap(r=>{const a=answerSchema.safeParse(r.body);return a.success?[a.data.run.runId]:[];});
    const runs=ids.length?z.array(z.object({id:uuid,status:z.string()})).parse(checked(await db.from('bookmark_pilot_agent_runs').select('id,status').eq('owner_id',ownerId).in('id',ids))):[];
    return Response.json({ messages:(rows || []).reverse().map(r=>{
      if(r.role!=='assistant')return {role:r.role,text:String(r.body.message||'').slice(0,26000)};
      const parsed=answerSchema.safeParse(r.body),run=parsed.success?runs.find(v=>v.id===parsed.data.run.runId):undefined;
      if(!parsed.success||!run||['queued','running'].includes(run.status))return {role:r.role,text:'此訊息無法安全讀取，請重新提問。'};
      const answer=terminalAnswer(run.status,parsed.data);return {role:r.role,text:answer.answer,answer};
    }) });
  }
  const run = await ownedRun();
  if (!run) return Response.json({ error:'run-not-found' },{status:404});
  if (body.action === 'agent_claim') {
    const rows = checked(await db.from('bookmark_pilot_agent_runs').update({status:'running',started_at:new Date().toISOString()}).eq('id',run.id).eq('owner_id',ownerId).eq('status','queued').select('id'));
    return Response.json({claimed:!!rows?.length});
  }
  if (body.action === 'agent_get_run') {
    if (['running','queued'].includes(run.status) && Date.now()-Date.parse(run.started_at || run.created_at)>120000) {
      checked(await db.from('bookmark_pilot_agent_runs').update({status:'failed',error_code:'RUN_INTERRUPTED',finished_at:new Date().toISOString()}).eq('id',run.id).in('status',['running','queued']));
      run.status='failed'; run.error_code='RUN_INTERRUPTED';
    }
    const message = z.object({body:answerSchema}).nullable().parse(checked(await db.from('bookmark_pilot_agent_messages').select('body').eq('run_id',run.id).eq('owner_id',ownerId).eq('role','assistant').maybeSingle()));
    return Response.json({run:runView(run,message?.body)});
  }
  if (body.action === 'agent_ui_state') {
    if(!['completed','needs_approval'].includes(run.status))return Response.json({error:'artifact-not-settled'},{status:409});
    const row=z.object({body:answerSchema}).nullable().parse(checked(await db.from('bookmark_pilot_agent_messages').select('body').eq('run_id',run.id).eq('owner_id',ownerId).eq('role','assistant').maybeSingle()));
    if(!row?.body.presentation)return Response.json({error:'artifact-unavailable'},{status:409});
    const state=uiStateSchema.parse(body.state),p=row.body.presentation;
    const schema=JSON.stringify(p.ir.forms.map(f=>({id:f.id,fields:f.fields})));
    const allowed=new Set(p.ir.forms.flatMap(f=>f.fields.map(v=>f.id+':'+v.id)));
    if(p.revision!==body.artifact_revision||state.schema!==schema||Object.keys(state.values).some(k=>!allowed.has(k))||state.revision!==(row.body.uiState?.revision||0))return Response.json({error:'state-conflict'},{status:409});
    const next={...state,revision:state.revision+1};
    const rows=checked(await db.from('bookmark_pilot_agent_messages').update({body:{...row.body,uiState:next}}).eq('run_id',run.id).eq('owner_id',ownerId).eq('role','assistant').eq('body',JSON.stringify(row.body)).select('run_id'));
    return rows?.length?Response.json({state:next}):Response.json({error:'state-conflict'},{status:409});
  }
  if (body.action === 'agent_cancel') {
    const rows = checked(await db.from('bookmark_pilot_agent_runs').update({status:'cancelled',cancelled_at:new Date().toISOString()}).eq('id',run.id).eq('owner_id',ownerId).in('status',['queued','running']).select('id'));
    return Response.json({cancelled:!!rows?.length || run.status==='cancelled'});
  }
  if (body.action === 'agent_finish') {
    const answer = terminalAnswer(run.status,answerSchema.parse(body.answer));
    if(answer.presentation&&(answer.presentation.artifactId!==run.id||answer.presentation.ir.turnId!==run.id||new TextEncoder().encode(answer.presentation.source).byteLength>98304))return Response.json({error:'artifact-mismatch'},{status:400});
    if (answer.run.runId!==run.id || answer.run.threadId!==run.thread_id || answer.run.traceId!==run.trace_id) return Response.json({error:'run-mismatch'},{status:400});
    if (run.status==='cancelled') { answer.run.status='cancelled'; answer.presentation=undefined; answer.answer='已取消。檢查已驗證操作記錄以確認取消前的寫入。'; }
    const summary={ route:answer.route,evidenceIds:answer.evidence.map(e=>e.evidenceId),toolCount:answer.events.filter(e=>e.type==='tool.started').length,specialistCount:answer.events.filter(e=>e.type==='specialist.started').length,limitations:answer.limitations };
    checked(await db.from('bookmark_pilot_agent_messages').upsert({owner_id:ownerId,thread_id:run.thread_id,run_id:run.id,role:'assistant',body:answer},{onConflict:'run_id,role'}));
    checked(await db.from('bookmark_pilot_agent_runs').update({status:answer.run.status,finished_at:new Date().toISOString(),provider:answer.route.provider,model:answer.route.model,workload:answer.route.workload,safe_summary:summary,error_code:answer.limitations[0] || null}).eq('id',run.id).eq('owner_id',ownerId).eq('status',run.status));
    if (answer.events.length) checked(await db.from('bookmark_pilot_agent_events').upsert(answer.events.map(e=>({owner_id:ownerId,run_id:run.id,seq:e.seq,event_type:e.type,payload:e})),{onConflict:'run_id,seq',ignoreDuplicates:true}));
    checked(await db.from('bookmark_pilot_agent_threads').update({updated_at:new Date().toISOString()}).eq('id',run.thread_id).eq('owner_id',ownerId));
    return Response.json({ok:true});
  }
  const key = z.string().max(240).parse(body.key);
  if (!key.startsWith(run.id+':') || !['action.create','decision.remember','watchedSource.create'].includes(key.slice(run.id.length+1))) return Response.json({error:'invalid-operation'},{status:400});
  if (body.action === 'agent_reserve') {
    if (run.status!=='running') return Response.json({error:'run-not-running'},{status:409});
    const hash=z.string().regex(/^[a-f0-9]{64}$/).parse(body.input_hash);
    const seq=1000+['action.create','decision.remember','watchedSource.create'].indexOf(key.slice(run.id.length+1));
    const result=await db.from('bookmark_pilot_agent_events').insert({owner_id:ownerId,run_id:run.id,seq,event_type:'mutation.reserved',operation_key:key,input_hash:hash,operation_state:'reserved'});
    if (!result.error) return Response.json({operation:{state:'reserved'}});
    if (result.error.code!=='23505') checked(result);
    const row=z.object({operation_state:z.string(),input_hash:z.string(),payload:z.object({result:z.unknown().optional()})}).parse(checked(await db.from('bookmark_pilot_agent_events').select('*').eq('operation_key',key).eq('owner_id',ownerId).single()));
    return Response.json({operation:row.operation_state==='verified' && row.input_hash===hash ? {state:'verified',result:row.payload?.result} : {state:'unknown'}});
  }
  if (body.action === 'agent_settle') {
    const state=z.enum(['verified','unknown']).parse(body.state);
    const parsedResult=state==='verified' ? mutationResult.parse(body.result) : undefined;
    const result=parsedResult && 'id' in parsedResult ? {id:parsedResult.id} : parsedResult;
    // A verified result is never downgraded after cancellation/error.
    checked(await db.from('bookmark_pilot_agent_events').update({operation_state:state,event_type:'mutation.'+state,payload:result ? {result} : {}}).eq('operation_key',key).eq('owner_id',ownerId).neq('operation_state','verified'));
    return Response.json({ok:true});
  }
  return Response.json({error:'agent-action-unavailable'},{status:400});
}
