import { NextRequest } from 'next/server';
import { agentXServer } from '../../../../lib/agent-x/server';
import { requireAgentOwner, agentJson, apiFailure } from '../../../../lib/agent-x/api';
export async function GET(request: NextRequest) { const owner=requireAgentOwner(request); if ('response' in owner) return owner.response;
  try { return agentJson({threads:await agentXServer().sessions.threads(owner.ownerId)}); } catch(error) { return apiFailure(error); } }
