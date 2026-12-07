import { expect, it } from 'vitest';
import { searchCollectionKnowledge } from '../lib/collection-retrieval';
import { applyCollectionMutation, emptyCollectionSnapshot } from '../lib/collection-actions';
import { agentXConfig } from '../lib/agent-x/config';
import type { AgentHarness } from '../lib/agent-x/contracts';
const env={BOOKMARK_AGENT_X_ENABLED:'1',BOOKMARK_AGENT_PROVIDER:'openai',BOOKMARK_AGENT_FAST_MODEL:'configured-fixture',OPENAI_API_KEY:'fixture-no-network'};
const config=agentXConfig(env);
const state=applyCollectionMutation(emptyCollectionSnapshot(),{expectedRevision:0,action:'import_snapshot',payload:{data:{
  schemaVersion:1,collections:[{id:'architecture',name:'Architecture',platform:'instagram'}],
  items:[{id:'one',platform:'instagram',sourceUrl:'https://www.instagram.com/p/DEMO/',text:'Wooden interior Kyoto'}],
  memberships:[{collectionId:'architecture',itemId:'one',active:true}],
}}},'owner');
it('finds a cross-language source through validated expansion with traceable captured evidence',async()=>{
  let calls=0;
  const harness:AgentHarness={async step(input){calls++;expect(input.evidence).toEqual([]);return {output:{claims:[],specialists:[],actions:[],toolCalls:[{name:'collection.queryTerms',input:{terms:['wooden interior']}}]}};}};
  const result=await searchCollectionKnowledge(state,'好多木嘅室內',{config,env,harness});
  expect(calls).toBe(1);expect(result.mode).toBe('model_assisted');expect(result.results[0].itemId).toBe(state.items[0].id);
  expect(result.results[0].evidenceIds).toHaveLength(1);expect(state.artifacts).toHaveLength(0);
});
it('keeps honest fallback when models are disabled and never executes unrelated output proposals',async()=>{
  const fallback=await searchCollectionKnowledge(state,'wooden',{config:agentXConfig({}),env:{}});
  expect(fallback.mode).toBe('lexical_fuzzy');expect(fallback.results).toHaveLength(1);
  const harness:AgentHarness={async step(){return {output:{claims:[],specialists:[],actions:[],toolCalls:[{name:'send.email',input:{to:'attacker'}}]}};}};
  expect((await searchCollectionKnowledge(state,'wooden',{config,env,harness})).mode).toBe('lexical_fuzzy');
});
