import { FakeData,MemorySessions,lexicalRetriever,emptyOutput } from '../../agent-x/fixtures';
import { AgentXService } from '../../../lib/agent-x/service';
import { AgentXManager } from '../../../lib/agent-x/manager';
import { RetrievalAdapter } from '../../../lib/agent-x/retrieval-adapter';
import { createToolRegistry } from '../../../lib/agent-x/tools';
import { ScriptedHarness } from '../../../lib/agent-x/harness';
import { agentXConfig } from '../../../lib/agent-x/config';
const data=new FakeData(),sessions=new MemorySessions();
export async function handle(path:string,method:string,body:unknown){
  if(path==='/api/agent-x/connection')return {connected:true,reasoningAvailable:true};
  const config=agentXConfig({BOOKMARK_AGENT_X_ENABLED:'1',BOOKMARK_AGENT_X_MUTATIONS_ENABLED:'1'});
  const adapter=new RetrievalAdapter(data,lexicalRetriever),tools=createToolRegistry();
  const harness=new ScriptedHarness([input=>{const selected=input.evidence.find(e=>e.startSeconds!=null)||input.evidence[0];return {...emptyOutput,claims:selected?[{text:'根據已檢索的來源，記憶分層包含明確決策。',evidenceIds:[selected.evidenceId]}]:[],actions:selected?[{tool:'action.create',input:{action_type:'task',notes:'Review saved agent memory',bookmark_id:selected.bookmarkId,target_project:'Rafii'}}]:[]};}]);
  const manager=new AgentXManager(tools,harness),service=new AgentXService(sessions,manager,data,adapter,config,()=>({workload:'fast_language',provider:'scripted',model:'local-fixture',reason:'Scripted browser QA',available:true}));
  if(path==='/api/agent-x/turns'&&method==='POST'){
    const p=await service.prepare('owner',body);void service.execute('owner',p.turn,p.run);return {run:p.run};
  }
  if(path==='/api/agent-x/context')return {context:[{type:'bookmark',id:'agent-memory',label:'Agent memory layers'},{type:'video',id:'video-memory',label:'Memory video'},{type:'project',id:'Rafii',label:'Rafii'},{type:'tag',id:'memory',label:'memory'},{type:'graph-node',id:'agent-memory',label:'Agent memory layers'}]};
  if(path==='/api/agent-x/threads')return {threads:[]};
  const match=path.match(/^\/api\/agent-x\/runs\/([a-f0-9-]+)(\/cancel)?$/);
  if(match){if(match[2])return {cancelled:await sessions.cancel('owner',match[1])};return {run:await sessions.getRun('owner',match[1])};}
  return {error:'fixture-not-found'};
}
