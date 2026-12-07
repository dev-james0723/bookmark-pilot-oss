import { NextRequest } from 'next/server';
import { z } from 'zod';
import { agentXServer } from '../../../../../lib/agent-x/server';
import { requireAgentOwner, agentJson, apiFailure } from '../../../../../lib/agent-x/api';
export async function GET(request: NextRequest, context:{params:Promise<{id:string}>}) { const owner=requireAgentOwner(request); if ('response' in owner) return owner.response;
  try { const id=z.uuid().parse((await context.params).id); const run=await agentXServer().sessions.getRun(owner.ownerId,id); return run ? agentJson({run}) : agentJson({error:'run-not-found'},404); } catch(error) { return apiFailure(error); } }
