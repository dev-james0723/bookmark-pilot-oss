import { z } from 'zod';
import { defineTool } from '../tool-registry';
import { scopedBookmarks } from '../retrieval-adapter';
import { queryGraph } from '../graph-adapter';
export const graphTools = [defineTool({ name: 'graph.query', description: 'Query saved metadata connections, not unsupported semantic relations.',
  input: z.object({ ids: z.array(z.string().min(1).max(160)).min(1).max(12) }).strict(),
  effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
  execute: async (input, ctx) => queryGraph(scopedBookmarks(await ctx.data.bookmarks(), ctx.turn.context, { query: '' }), input.ids as string[]), verify: async () => true })];
