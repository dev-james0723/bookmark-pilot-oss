import { z } from 'zod';
import { defineTool } from '../tool-registry';
export const projectTools = [defineTool({ name: 'project.listFocus', description: 'Read explicit active project/topic focus signals.', input: z.object({}).strict(),
  effect: 'READ', permission: 'owner', approval: 'none', idempotency: 'read',
  execute: async (_, ctx) => (await ctx.data.focus()).slice(0, 20), verify: async () => true })];
