import { z } from 'zod';
import { defineTool } from '../tool-registry';
import { scopedItem } from './bookmark';
export const actionInput = z.object({ bookmark_id: z.string().max(160).nullable().default(null),
  action_type: z.enum(['task', 'project_note', 'implementation', 'prompt', 'research_question', 'send_to_agent']),
  target_project: z.string().max(120).nullable().default(null), notes: z.string().trim().min(1).max(4000) }).strict();
export const actionTools = [
  defineTool({ name: 'action.list', description: 'Read owner actions.', input: z.object({}).strict(), effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (_, ctx) => (await ctx.data.actions()).slice(0, 30), verify: async () => true }),
  defineTool({ name: 'action.create', description: 'Create a Bookmark Pilot-native action; send_to_agent is a local handoff record, never external execution.', input: actionInput,
    effect: 'INTERNAL_STATEFUL_WRITE', permission: 'owner', approval: 'explicit_owner_request', idempotency: 'durable_run_operation',
    execute: async (input, ctx) => { if (input.bookmark_id) await scopedItem(String(input.bookmark_id), ctx); return ctx.data.createAction(input); },
    verify: async (input, result, ctx) => { const row = result as { id?: string }; if (!row?.id) return false;
      const saved = (await ctx.data.actions()).find(r => r.id === row.id);
      return !!saved && Object.entries(input).every(([key, value]) => (saved[key] ?? null) === value); } }),
];
