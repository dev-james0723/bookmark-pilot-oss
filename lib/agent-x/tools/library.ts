import { z } from 'zod';
import { defineTool } from '../tool-registry';
import type { EvidenceQuery } from '../retrieval-adapter';
export const evidenceQuerySchema = z.object({ query: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(20).optional(),
  bookmarkIds: z.array(z.string().min(1).max(160)).max(12).optional(), project: z.string().max(120).optional(),
  videoOnly: z.boolean().optional(), author: z.string().max(120).optional(), after: z.iso.datetime().optional(), before: z.iso.datetime().optional() }).strict();
export const libraryTools = ['library.search', 'library.retrieveEvidence'].map(name => defineTool({
  name, description: 'Retrieve bounded saved library evidence via Intelligence v2; context scope is enforced.',
  input: evidenceQuerySchema, effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
  execute: (input, ctx) => ctx.retrieval.search(input as EvidenceQuery, ctx.turn.context), verify: async () => true,
}));
