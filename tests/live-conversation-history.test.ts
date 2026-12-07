import { expect,it } from 'vitest';
import type { AgentXAnswer } from '../lib/agent-x/contracts';
const path='../lib/agent-x/conversation-history';
const history=await import(path).catch(()=>({}));
const answer={answer:'A saved source supports this.',evidence:[{evidenceId:'e1',bookmarkId:'1',title:'Source',excerpt:'Captured wording',whyRelevant:'Matches',coverage:'source',origin:'library',observedAt:'2026-10-01T01:02:03Z'}],actions:[],run:{runId:'run-1',traceId:'trace-1',status:'completed'},mode:'retrieval-only',events:[],limitations:[],route:{workload:'deterministic',provider:'local',model:null,reason:'Fixture',available:true}} as AgentXAnswer;
it('retains the completed question and its structured evidence when starting a follow-up',()=>{
  expect(typeof history.retainCompletedTurn).toBe('function');
  const previous=[{role:'user',text:'Earlier question'}];
  const next=history.retainCompletedTurn(previous,'Which saved source?',answer);
  expect(previous).toEqual([{role:'user',text:'Earlier question'}]);
  expect(next.slice(-2)).toEqual([{role:'user',text:'Which saved source?'},{role:'assistant',text:answer.answer,answer}]);
  expect(next.at(-1).answer.evidence[0].observedAt).toBe('2026-10-01T01:02:03Z');
});
it('does not duplicate a completed run already restored from the server',()=>{
  expect(typeof history.retainCompletedTurn).toBe('function');
  const previous=[{role:'user',text:'Which saved source?'},{role:'assistant',text:answer.answer,answer}];
  expect(history.retainCompletedTurn(previous,'Which saved source?',answer)).toEqual(previous);
  expect(history.retainCompletedTurn(previous,'A failed attempt',undefined)).toEqual(previous);
});
it('bounds local conversation retention to the latest sixteen messages',()=>{
  expect(typeof history.retainCompletedTurn).toBe('function');
  const previous=Array.from({length:16},(_,i)=>({role:'user',text:String(i)}));
  const next=history.retainCompletedTurn(previous,'Which saved source?',answer);
  expect(next).toHaveLength(16);expect(next[0].text).toBe('2');expect(next.at(-1).answer).toBe(answer);
});
