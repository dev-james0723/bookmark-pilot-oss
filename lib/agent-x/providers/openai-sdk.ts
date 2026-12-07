import 'server-only';
import { Agent, Runner, OpenAIProvider, type JsonSchemaDefinition } from '@openai/agents';
import OpenAI from 'openai';
import { z } from 'zod';
import { getVercelOidcToken } from '@vercel/oidc';
import { AgentXError, modelOutputSchema, type AgentHarness, type ModelInput } from '../contracts';
import type { AgentXConfig } from '../config';

// A non-strict transport schema accommodates the registry's varied tool inputs.
// The product's strict Zod validation and per-tool policies still enforce every result.
const outputType: JsonSchemaDefinition = { type: 'json_schema', name: 'bookmark_agent_x_turn', strict: false,
  schema: z.toJSONSchema(modelOutputSchema, { target: 'draft-7' }) as JsonSchemaDefinition['schema'] };

// The only SDK import in product code. No SDK sessions/state, tools, handoffs or trace export.
export class OpenAISdkHarness implements AgentHarness {
  constructor(private readonly config: AgentXConfig) {}
  async step(input: ModelInput) {
    if (!input.route.available || input.route.provider !== this.config.provider || !input.route.model) throw new AgentXError('MODEL_ROUTE_UNAVAILABLE');
    const gateway = this.config.provider === 'gateway';
    const oidc = gateway && this.config.gatewayAuth === 'oidc';
    // Request-scoped tokens change between invocations. Never cache or export them.
    let key: string | undefined;
    try { key = oidc ? await getVercelOidcToken() : gateway ? process.env.AI_GATEWAY_API_KEY : process.env.OPENAI_API_KEY; }
    catch { throw new AgentXError('GATEWAY_OIDC_UNAVAILABLE'); }
    if (!key) throw new AgentXError(oidc ? 'GATEWAY_OIDC_UNAVAILABLE' : 'MODEL_SECRET_UNAVAILABLE');
    if (oidc && !/^https:\/\/ai-gateway\.vercel\.sh\/v1\/?$/.test(process.env.AI_GATEWAY_ENDPOINT || 'https://ai-gateway.vercel.sh/v1')) throw new AgentXError('GATEWAY_OIDC_ENDPOINT_INVALID');
    const client = new OpenAI({ apiKey: key, baseURL: gateway ? process.env.AI_GATEWAY_ENDPOINT || 'https://ai-gateway.vercel.sh/v1' : undefined,
      maxRetries: 0, timeout: this.config.maxRunSeconds * 1000 });
    const provider = new OpenAIProvider({ openAIClient: client, useResponses: !gateway, strictFeatureValidation: true });
    const payload = JSON.stringify({ message: input.message, context: input.context, history: input.history,
      evidence: input.evidence, library:input.library, toolCatalog: input.toolCatalog, observations: input.observations });
    if (payload.length > input.maxInputChars) throw new AgentXError('MODEL_INPUT_TOO_LARGE');
    const agent = new Agent({ name: input.agent === 'manager' ? 'Agent X' : input.agent, instructions: input.instructions,
      model: input.route.model, outputType, modelSettings: { maxTokens: input.maxOutputTokens, parallelToolCalls: false } });
    const runner = new Runner({ modelProvider: provider, tracingDisabled: true, traceIncludeSensitiveData: false });
    try {
      const result = await runner.run(agent, payload, { maxTurns: 1, signal: input.signal });
      const raw = result.finalOutput;
      if (JSON.stringify(raw)?.length > 16000) throw new AgentXError('MODEL_OUTPUT_TOO_LARGE');
      const output = modelOutputSchema.safeParse(typeof raw === 'string' ? JSON.parse(raw) : raw);
      if (!output.success) throw new AgentXError('MODEL_OUTPUT_INVALID');
      return { output: output.data, usage: { inputTokens: result.state.usage.inputTokens, outputTokens: result.state.usage.outputTokens } };
    } catch (error) {
      if (input.signal.aborted) throw new AgentXError('CANCELLED');
      if (error instanceof AgentXError) throw error;
      if (error instanceof SyntaxError) throw new AgentXError('MODEL_OUTPUT_INVALID');
      // Never persist provider error bodies, requests or headers.
      throw new AgentXError('MODEL_STEP_FAILED');
    } finally { await provider.close(); }
  }
}
