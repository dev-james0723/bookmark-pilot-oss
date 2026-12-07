import { z } from 'zod';
import { defineTool } from '../tool-registry';
import { scopedItem } from './bookmark';
import { evidenceQuerySchema } from './library';
import type { EvidenceQuery } from '../retrieval-adapter';
export const videoTools = [
  defineTool({ name: 'video.getAnalysis', description: 'Read existing Watch It summary/key moments, timestamp evidence and partial transcript.',
    input: z.object({ id: z.string().min(1).max(160) }).strict(), effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (input, ctx) => { await scopedItem(String(input.id), ctx); return ctx.retrieval.search({ query: 'video', bookmarkIds: [String(input.id)], videoOnly: true, limit: 12 }, [{ type: 'video', id: String(input.id) }, ...ctx.turn.context]); }, verify: async () => true }),
  defineTool({ name: 'video.searchEvidence', description: 'Search existing video evidence through Intelligence v2, preserving real timestamps.',
    input: evidenceQuerySchema, effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: (input, ctx) => ctx.retrieval.search({ ...input, videoOnly: true } as EvidenceQuery, ctx.turn.context), verify: async () => true }),
];
