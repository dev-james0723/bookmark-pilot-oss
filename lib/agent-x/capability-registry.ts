import { z } from 'zod';
import registry from '../../skills/agent-x/registry.json';
import { specialistNames } from './contracts';

export const capabilitySchema = z.object({
  id: z.string().min(1), version: z.string().regex(/^\d+\.\d+\.\d+$/), contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  kind: z.enum(['knowledge', 'workflow', 'tool', 'policy', 'evaluator']), active: z.boolean(),
  description: z.string().min(1), intents: z.array(z.string()).min(1), agents: z.array(z.string()).min(1),
  consumers: z.array(z.string()).min(1), implementation: z.string().min(1),
  personalization: z.enum(['overlay_only', 'none']), risk: z.enum(['low', 'medium', 'high']), tests: z.array(z.string()).min(1),
  command: z.string().optional(), specialist: z.enum(specialistNames).optional(), tool: z.string().optional(),
}).strict();
export const capabilities = z.array(capabilitySchema).parse(registry);
export function validateRegistry(entries: unknown[], registeredTools: string[], implementsRef: (path: string) => boolean) {
  const parsed = z.array(capabilitySchema).parse(entries); const seen = new Set<string>();
  for (const c of parsed) {
    if (seen.has(c.id)) throw new Error('DUPLICATE_CAPABILITY'); seen.add(c.id);
    if (!c.active) continue;
    if (!implementsRef(c.implementation) || !c.consumers.every(implementsRef) || !c.tests.every(implementsRef)) throw new Error('ORPHAN_CAPABILITY');
    if (c.kind === 'tool' && (!c.tool || !registeredTools.includes(c.tool))) throw new Error('UNREGISTERED_TOOL_CAPABILITY');
    if ((c.kind === 'policy' || c.kind === 'evaluator') && !implementsRef(c.implementation)) throw new Error('MISSING_POLICY_IMPLEMENTATION');
  }
  return parsed;
}
export const skillCommands = capabilities.filter(c => c.active && c.command).map(c => ({ id: c.id, command: c.command!, description: c.description }));
export const personalOverlaySchema = z.object({ language: z.string().max(40).optional(),
  explanationStyle: z.enum(['concise', 'detailed']).optional(), preferredProject: z.string().max(120).optional(),
  outputFormat: z.enum(['prose', 'bullets', 'memo']).optional() }).strict();
