import { afterEach,describe,it,expect,vi } from 'vitest';
vi.mock('server-only',()=>({}));
vi.mock('@vercel/oidc',()=>({getVercelOidcToken:vi.fn()}));
import { getVercelOidcToken } from '@vercel/oidc';
import { OpenAISdkHarness } from '../../lib/agent-x/providers/openai-sdk';
import { agentXConfig } from '../../lib/agent-x/config';
import { RUNTIME_INSTRUCTIONS } from '../../lib/agent-x/harness';
import type { ModelInput } from '../../lib/agent-x/contracts';
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetAllMocks();});
function input(provider:'gateway'|'openai'):ModelInput{return {agent:'manager',instructions:RUNTIME_INSTRUCTIONS,message:'Read memory',evidence:[],context:[],history:[],toolCatalog:[],observations:[],route:{provider,model:provider==='gateway'?'openai/fixture-model':'fixture-model',workload:'fast_language',reason:'Transport fixture',available:true},signal:new AbortController().signal,maxOutputTokens:100,maxInputChars:20000};}
describe('Actual SDK adapter with fixture HTTP (no paid model calls)',()=>{
  it('Gateway uses qualified Chat Completions, zero retries and no trace exporter traffic',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','test-fixture-only');vi.stubEnv('AI_GATEWAY_ENDPOINT','https://gateway.example/v1');
    const calls:Array<{url:string;body:Record<string,unknown>}>=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string|URL,options:RequestInit)=>{calls.push({url:String(url),body:JSON.parse(String(options.body))});return new Response(JSON.stringify({id:'fixture',object:'chat.completion',created:1,model:'openai/fixture-model',choices:[{index:0,message:{role:'assistant',content:JSON.stringify({claims:[],toolCalls:[],specialists:[],actions:[]})},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}),{headers:{'Content-Type':'application/json'}});}));
    const result=await new OpenAISdkHarness(agentXConfig({BOOKMARK_AGENT_PROVIDER:'gateway'})).step(input('gateway'));
    expect(result.output.claims).toEqual([]);expect(result.usage).toEqual({inputTokens:10,outputTokens:10});expect(calls).toHaveLength(1);expect(calls[0].url).toBe('https://gateway.example/v1/chat/completions');expect(calls[0].body.model).toBe('openai/fixture-model');expect(JSON.stringify(calls[0].body)).not.toContain('test-fixture-only');
    expect(calls[0].body.response_format).toMatchObject({type:'json_schema',json_schema:{name:'bookmark_agent_x_turn',strict:false,schema:{additionalProperties:false,properties:{claims:expect.any(Object),toolCalls:expect.any(Object)}}}});
  });
  it('a failed Gateway transport cannot retry or switch to OpenAI',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','test-fixture-only');vi.stubEnv('AI_GATEWAY_ENDPOINT','https://gateway.example/v1');vi.stubEnv('OPENAI_API_KEY','other-test-fixture');
    const calls:string[]=[];vi.stubGlobal('fetch',vi.fn(async(url:string|URL)=>{calls.push(String(url));return new Response('{"error":{"message":"fixture failure"}}',{status:503,headers:{'Content-Type':'application/json'}});}));
    await expect(new OpenAISdkHarness(agentXConfig({BOOKMARK_AGENT_PROVIDER:'gateway'})).step(input('gateway'))).rejects.toThrow('MODEL_STEP_FAILED');expect(calls).toEqual(['https://gateway.example/v1/chat/completions']);
  });
  it('rejects uncited prose or unknown output fields after a successful HTTP response',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','test-fixture-only');vi.stubEnv('AI_GATEWAY_ENDPOINT','https://gateway.example/v1');
    const fetch=vi.fn(async()=>new Response(JSON.stringify({id:'fixture',object:'chat.completion',created:1,model:'openai/fixture-model',choices:[{index:0,message:{role:'assistant',content:JSON.stringify({answer:'Uncited private-token-fixture'})},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}),{headers:{'Content-Type':'application/json'}}));
    vi.stubGlobal('fetch',fetch);
    await expect(new OpenAISdkHarness(agentXConfig({BOOKMARK_AGENT_PROVIDER:'gateway'})).step(input('gateway'))).rejects.toThrow('MODEL_OUTPUT_INVALID');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('keeps a structured cited answer as an object instead of coercing it into text',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','test-fixture-only');vi.stubEnv('AI_GATEWAY_ENDPOINT','https://gateway.example/v1');
    const claims=[{text:'Typography makes the hierarchy readable.',evidenceIds:['bookmark:design:post']}];
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({id:'fixture',object:'chat.completion',created:1,model:'openai/fixture-model',choices:[{index:0,message:{role:'assistant',content:JSON.stringify({claims,toolCalls:[],specialists:[],actions:[]})},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:30,total_tokens:40}})));
    const request=input('gateway');request.evidence=[{evidenceId:'bookmark:design:post',bookmarkId:'design',title:'Web Design',excerpt:'Clear hierarchy and readable typography.',origin:'library',coverage:'source',whyRelevant:'Keyword match'}];
    const result=await new OpenAISdkHarness(agentXConfig({BOOKMARK_AGENT_PROVIDER:'gateway'})).step(request);
    expect(result.output.claims).toEqual(claims);expect(result.usage?.outputTokens).toBe(30);
  });
});

describe('Explicit server-only Vercel OIDC transport',()=>{
  const config=agentXConfig({BOOKMARK_AGENT_PROVIDER:'gateway',BOOKMARK_AGENT_GATEWAY_AUTH:'oidc'});
  it('reads a fresh token for each step and never sends it in the model payload',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','must-not-use-static-key');vi.stubEnv('OPENAI_API_KEY','must-not-use-direct-key');
    vi.mocked(getVercelOidcToken).mockResolvedValueOnce('fixture-oidc-first').mockResolvedValueOnce('fixture-oidc-second');
    const requests:Array<{url:string;authorization:string|null;body:string}>=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string|URL,options:RequestInit)=>{
      requests.push({url:String(url),authorization:new Headers(options.headers).get('authorization'),body:String(options.body)});
      return new Response(JSON.stringify({id:'fixture',object:'chat.completion',created:1,model:'openai/fixture-model',choices:[{index:0,message:{role:'assistant',content:JSON.stringify({claims:[],toolCalls:[],specialists:[],actions:[]})},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}),{headers:{'Content-Type':'application/json'}});
    }));
    const harness=new OpenAISdkHarness(config);
    const results=[await harness.step(input('gateway')),await harness.step(input('gateway'))];
    expect(getVercelOidcToken).toHaveBeenCalledTimes(2);
    expect(requests.map(r=>r.authorization)).toEqual(['Bearer fixture-oidc-first','Bearer fixture-oidc-second']);
    for(const request of requests){expect(request.url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');expect(request.body).not.toMatch(/fixture-oidc|must-not-use/);}
    expect(JSON.stringify(results)).not.toMatch(/fixture-oidc|must-not-use/);
  });
  it('redacts failed token resolution and cannot fall back to either paid key',async()=>{
    vi.stubEnv('AI_GATEWAY_API_KEY','must-not-use');vi.stubEnv('OPENAI_API_KEY','must-not-use');
    vi.mocked(getVercelOidcToken).mockRejectedValue(new Error('private-token-error-fixture'));
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    await expect(new OpenAISdkHarness(config).step(input('gateway'))).rejects.toThrow('GATEWAY_OIDC_UNAVAILABLE');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not send a Vercel token to a custom Gateway endpoint',async()=>{
    vi.stubEnv('AI_GATEWAY_ENDPOINT','https://other.example/v1');vi.mocked(getVercelOidcToken).mockResolvedValue('fixture-oidc');
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    await expect(new OpenAISdkHarness(config).step(input('gateway'))).rejects.toThrow('GATEWAY_OIDC_ENDPOINT_INVALID');expect(fetch).not.toHaveBeenCalled();
  });
});
