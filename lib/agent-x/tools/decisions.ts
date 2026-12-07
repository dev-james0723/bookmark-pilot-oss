import { z } from 'zod';
import { defineTool } from '../tool-registry';
import { scopedItem } from './bookmark';
export const decisionInput = z.object({ bookmark_id: z.string().max(160).nullable().default(null), subject: z.string().trim().min(1).max(240),
  decision: z.string().trim().min(1).max(4000), reason: z.string().max(2000).default('') }).strict();
export const decisionTools = [
  defineTool({ name: 'decision.list', description: 'Read explicit remembered owner decisions.', input: z.object({}).strict(), effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (_, ctx) => (await ctx.data.decisions()).slice(0, 30), verify: async () => true }),
  defineTool({ name: 'decision.remember', description: 'Remember an explicitly requested owner decision using existing Bookmark Pilot state.', input: decisionInput,
    effect: 'INTERNAL_STATEFUL_WRITE', permission: 'owner', approval: 'explicit_owner_request', idempotency: 'durable_run_operation',
    execute: async (input, ctx) => { if (input.bookmark_id) await scopedItem(String(input.bookmark_id), ctx); return ctx.data.rememberDecision(input); },
    verify: async (input, result, ctx) => { const row = result as { id?: string }; if (!row?.id) return false;
      const saved = (await ctx.data.decisions()).find(r => r.id === row.id);
      return !!saved && Object.entries(input).every(([key, value]) => (saved[key] ?? null) === value); } }),
];
