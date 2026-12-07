import { expect,it } from 'vitest';
const path='../supabase/functions/bookmark-pilot-store/agent-x-state';
const {handleAgentXState}=await import(path);
it('restores persisted answer evidence and full text in owner-scoped history',async()=>{
  const answer={answer:'a'.repeat(1000),evidence:[{evidenceId:'1',bookmarkId:'1',title:'Original',excerpt:'Source',whyRelevant:'match',coverage:'source',origin:'library',publishedAt:null}],actions:[],run:{runId:'00000000-0000-4000-8000-000000000001',traceId:'ax_fixture',status:'completed'},mode:'retrieval-only',route:{workload:'deterministic',provider:'local',model:null,reason:'fixture',available:false},events:[],limitations:[]};
  const db={from:(table:string)=>{
    const chain={select:()=>chain,eq:()=>chain,order:()=>chain,maybeSingle:async()=>({data:{user_id:'owner'}}),limit:async()=>({data:[{role:'assistant',body:answer}]}),in:async()=>({data:[{id:answer.run.runId,status:'completed'}]})};
    expect(['bookmark_pilot_x_connection','bookmark_pilot_agent_messages','bookmark_pilot_agent_runs']).toContain(table);return chain;
  }};
  const response=await handleAgentXState(db,{action:'agent_history',owner_id:'owner',thread_id:'00000000-0000-4000-8000-000000000001'});
  const result=await response.json();expect(result.messages[0].text).toHaveLength(1000);
  expect(result.messages[0].answer.evidence[0]).toMatchObject({evidenceId:'1',publishedAt:null});
});
