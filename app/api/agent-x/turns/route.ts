import { after, NextRequest } from 'next/server';
import { agentXServer } from '../../../../lib/agent-x/server';
import { requireAgentOwner, agentJson, boundedBody, apiFailure } from '../../../../lib/agent-x/api';
export const runtime = 'nodejs';
export const maxDuration = 120;
export async function POST(request: NextRequest) {
  const owner=requireAgentOwner(request); if ('response' in owner) return owner.response;
  try {
    const {service}=agentXServer(); const {turn,run}=await service.prepare(owner.ownerId,await boundedBody(request));
    if (run.status==='queued') after(async()=>{ await service.execute(owner.ownerId,turn,run).catch(()=>undefined); });
    return agentJson({run},202);
  } catch(error) { return apiFailure(error); }
}
