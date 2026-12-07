import { describe, it, expect } from 'vitest';
import type { ZodType } from 'zod';
import type { AgentXAnswer } from '../../lib/agent-x/contracts';
// Load the Deno module through Vitest's npm-specifier alias without pulling its
// Deno-only type imports into the Next.js TypeScript program.
const stateModulePath='../../supabase/functions/bookmark-pilot-store/agent-x-state';
const { answerSchema } = await import(stateModulePath) as {answerSchema:ZodType<AgentXAnswer>};
import { agentXConfig } from '../../lib/agent-x/config';
import { routeModel } from '../../lib/agent-x/model-router';
import { AgentXManager } from '../../lib/agent-x/manager';
import { AgentXService } from '../../lib/agent-x/service';
import { RetrievalAdapter } from '../../lib/agent-x/retrieval-adapter';
import { ScriptedHarness } from '../../lib/agent-x/harness';
import { createToolRegistry } from '../../lib/agent-x/tools';
import { FakeData, MemorySessions, lexicalRetriever, turn, emptyOutput } from './fixtures';

describe('Web runtime and deployed private-store answer contract',()=>{
  it('retains a stale inventory warning when a model step fails',async()=>{
    const raw=new FakeData();const data=Object.assign(raw,{inventory:async()=>({items:await raw.bookmarks(),status:{loaded:3,totalStored:3,complete:true,lastSuccessAt:'2026-09-27T09:00:19Z',observedAt:'2026-10-18T00:00:00Z',stale:true}})});
    const sessions=new MemorySessions(),retrieval=new RetrievalAdapter(data,lexicalRetriever),config=agentXConfig();
    const manager=new AgentXManager(createToolRegistry(),{step:async()=>{throw new Error('fixture failure');}});
    const service=new AgentXService(sessions,manager,data,retrieval,config,()=>({provider:'scripted',model:'fixture',workload:'fast_language',available:true,reason:'fixture'}));
    const prepared=await service.prepare('owner',turn());const answer=await service.execute('owner',prepared.turn,prepared.run);
    expect(answer?.run.status).toBe('failed');expect(answer?.library).toMatchObject({stale:true,lastSuccessAt:'2026-09-27T09:00:19Z'});
  });
  it('accepts source freshness metadata and annotation provenance without weakening strict validation',()=>{
    const e={evidenceId:'e1',bookmarkId:'1',title:'Display',excerpt:'Source',sourceUrl:'https://x.com/i/status/1',whyRelevant:'Match',coverage:'annotation',origin:'library',publishedAt:null,firstSeenAt:'2026-09-27T00:00:00Z',observedAt:null,captureCoverage:'post-only',lastSyncSuccessAt:'2026-09-27T09:00:19Z'};
    const answer={answer:'Source',evidence:[e],actions:[],run:{runId:'00000000-0000-4000-8000-000000000001',traceId:'ax_test',status:'completed'},mode:'retrieval-only',route:{provider:'local',model:null,workload:'deterministic',reason:'fixture',available:false},events:[],limitations:[]};
    expect(answerSchema.safeParse(answer).success).toBe(true);
  });
  it('persists a complete OIDC cloud answer using the actual strict store schema',async()=>{
    const config=agentXConfig({BOOKMARK_AGENT_X_ENABLED:'1',BOOKMARK_AGENT_GATEWAY_AUTH:'oidc',BOOKMARK_AGENT_FAST_MODEL:'openai/fixture'});
    const route=routeModel(config,'fast_language',{VERCEL:'1'});
    const sessions=new MemorySessions(),data=new FakeData(),retrieval=new RetrievalAdapter(data,lexicalRetriever);
    const service=new AgentXService(sessions,new AgentXManager(createToolRegistry(),new ScriptedHarness([emptyOutput])),data,retrieval,config,()=>route);
    const prepared=await service.prepare('owner',turn());
    const answer=await service.execute('owner',prepared.turn,prepared.run);
    expect(answer?.run.status).toBe('completed');expect(answer?.mode).toBe('cloud');
    const persisted=answerSchema.parse(answer);
    expect(persisted.route.reason).toContain('Vercel OIDC');expect(persisted.evidence.length).toBeGreaterThan(0);
    expect(()=>answerSchema.parse({...answer,route:{...route,authorization:'must-never-persist'}})).toThrow();
  });
});
