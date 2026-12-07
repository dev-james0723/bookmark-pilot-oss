import { NextRequest } from 'next/server';
import { z } from 'zod';
import { agentXServer } from '../../../../../../lib/agent-x/server';
import { requireAgentOwner, agentJson, apiFailure } from '../../../../../../lib/agent-x/api';
export async function POST(request: NextRequest, context:{params:Promise<{id:string}>}) { const owner=requireAgentOwner(request); if ('response' in owner) return owner.response;
  try { const id=z.uuid().parse((await context.params).id); return agentJson({cancelled:await agentXServer().sessions.cancel(owner.ownerId,id)}); } catch(error) { return apiFailure(error); } }
