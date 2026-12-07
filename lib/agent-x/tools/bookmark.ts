import { z } from 'zod';
import { AgentXError } from '../contracts';
import { defineTool, type ToolContext } from '../tool-registry';
import { scopedBookmarks } from '../retrieval-adapter';
import { queryGraph } from '../graph-adapter';
export async function scopedItem(id: string, ctx: ToolContext) {
  const item = scopedBookmarks(await ctx.data.bookmarks(), ctx.turn.context, { query: '' }).find(i => i.id === id);
  if (!item) throw new AgentXError('BOOKMARK_NOT_IN_SCOPE'); return item;
}
const input = z.object({ id: z.string().min(1).max(160) }).strict();
export const bookmarkTools = [
  defineTool({ name: 'bookmark.get', description: 'Read a saved bookmark with evidence.', input,
    effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (args, ctx) => { await scopedItem(String(args.id), ctx); return ctx.retrieval.search({ query: 'saved item', bookmarkIds: [String(args.id)] }, [{ type: 'bookmark', id: String(args.id) }, ...ctx.turn.context]); }, verify: async () => true }),
  defineTool({ name: 'bookmark.related', description: 'Read explainable metadata relationships; no fabricated semantic edges.', input,
    effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
    execute: async (args, ctx) => { await scopedItem(String(args.id), ctx); const items = scopedBookmarks(await ctx.data.bookmarks(), ctx.turn.context, { query: '' }); return queryGraph(items, [String(args.id), ...items.map(i => i.id)].slice(0, 12)); }, verify: async () => true }),
];
