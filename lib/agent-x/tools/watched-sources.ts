import { z } from 'zod';
import { defineTool } from '../tool-registry';
export const watchedInput = z.object({ source_type: z.enum(['x_author', 'domain', 'repo']), source_key: z.string().trim().min(1).max(240),
  label: z.string().max(240).default(''), enabled: z.boolean().default(true) }).strict();
export const watchedSourceTools = [
  defineTool({ name: 'watchedSource.list', description: 'Read existing watched sources.', input: z.object({}).strict(), effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (_, ctx) => (await ctx.data.watchedSources()).slice(0, 30), verify: async () => true }),
  defineTool({ name: 'watchedSource.create', description: 'Watch an explicitly requested source, using the existing watched-source model.', input: watchedInput,
    effect: 'INTERNAL_STATEFUL_WRITE', permission: 'owner', approval: 'explicit_owner_request', idempotency: 'durable_run_operation',
    execute: async (input, ctx) => { await ctx.data.watchSource(input); return { source_type: input.source_type, source_key: input.source_key }; },
    verify: async (input, _, ctx) => { const saved = (await ctx.data.watchedSources()).find(r => r.source_type === input.source_type && r.source_key === input.source_key);
      return !!saved && saved.enabled === input.enabled && saved.label === (input.label || input.source_key); } }),
];
