import { z } from 'npm:zod@4';
const id=z.string().min(1).max(240);
export const claimSchema=z.object({text:z.string().max(26000),sourceIds:z.array(id).max(20)}).strict();
// Strict, inert JSONB extension. No generated programs are executed by the store.
export function presentationSchema(evidence:z.ZodType) {
 return z.object({version:z.literal('askx.ui.v1'),artifactId:z.uuid(),revision:z.number().int().min(1).max(2),status:z.enum(['generated','fallback']),metadata:z.object({registry:z.literal('askx.ui.v1'),schemaHash:z.string().regex(/^[a-f0-9]{64}$/),promptHash:z.string().regex(/^[a-f0-9]{64}$/),contentHash:z.string().regex(/^[a-f0-9]{64}$/),model:z.string().max(200).nullable(),durationMs:z.number().nonnegative(),inputTokens:z.number().int().nonnegative().nullable(),outputTokens:z.number().int().nonnegative().nullable()}).strict().optional(),source:z.string().max(98304),reason:z.string().max(100).optional(),ir:z.object({
  version:z.literal('askx.answer.v1'),turnId:z.uuid(),capturedAt:z.iso.datetime(),question:z.string().max(4000),origin:z.object({context:z.array(z.object({type:z.enum(['bookmark','video','project','topic','tag','graph-node']),id:z.string().max(160),label:z.string().max(180).optional()}).strict()).max(12),requestedSkill:z.string().max(40).optional()}).strict().optional(),scope:z.enum(['selection','library','video','project','general']),
  coverage:z.object({examined:z.number().int().min(0).max(20),available:z.number().int().nonnegative().nullable(),complete:z.boolean(),observedAt:z.string().nullable()}).strict(),
  claims:z.array(claimSchema.extend({id})).max(12),sources:z.array(evidence).max(20),
  datasets:z.array(z.object({id,columns:z.array(z.string().max(80)).max(6),rows:z.array(z.array(z.string().max(1200)).max(6)).max(20)}).strict()).max(8),
  moments:z.array(z.object({id,sourceId:id,seconds:z.number().finite().nonnegative()}).strict()).max(20),
  followups:z.array(z.object({id,text:z.string().max(800)}).strict()).max(3),
  forms:z.array(z.object({id,fields:z.array(z.object({id,label:z.string().max(180),required:z.boolean()}).strict()).max(8)}).strict()).max(2)
 }).strict()}).strict();
}

export const uiStateSchema=z.object({version:z.literal('askx.state.v1'),schema:z.string().max(6000),revision:z.number().int().nonnegative(),values:z.record(z.string().max(240),z.string().max(1000)).refine(v=>Object.keys(v).length<=16)}).strict();
