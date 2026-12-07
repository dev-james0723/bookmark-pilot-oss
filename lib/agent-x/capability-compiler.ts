import { capabilities } from './capability-registry';
import type { AgentXTurn, SpecialistName, Workload } from './contracts';
import { explicitWriteRequest } from './approvals';

export function compileCapabilities(turn: AgentXTurn) {
  let command = (turn.requestedSkill || turn.message.match(/^\/([\w-]+)/)?.[1] || '').replace(/^\//, '');
  if (command && !capabilities.some(c => c.command === command && c.active)) throw new Error('CAPABILITY_NOT_REGISTERED');
  if (!command) {
    if (turn.mutation || ['action.create', 'decision.remember', 'watchedSource.create'].some(n => explicitWriteRequest(turn, n))) command = 'action';
    else if (/newer|latest|current web|更新|最新|fact.check/i.test(turn.message)) command = 'research';
    else if (turn.context.some(c => c.type === 'video') || /timestamp|where.{0,30}(explain|say)|影片|視頻|邊度|幾分/i.test(turn.message)) command = 'watch';
    else if (/remember saving|saved.{0,30}ago|recall|記得.*save|記得.*收藏|搵返/i.test(turn.message)) command = 'recall';
    else if (/compare|synthesize|brief|比較|整合|綜合/i.test(turn.message)) command = 'synthesize';
    else if (/organize|duplicate|分類|重複|整理/i.test(turn.message)) command = 'organize';
    else if (turn.context.some(c => c.type === 'graph-node')) command = 'connect';
    else command = 'read';
  }
  const workflow = capabilities.find(c => c.command === command && c.active)!;
  const specialist = workflow.specialist as SpecialistName;
  const tools = capabilities.filter(c => c.kind === 'tool' && c.active && c.agents.includes(specialist)).map(c => c.tool!);
  const workload: Workload = ['research', 'fact-check'].includes(command) ? 'research'
    : ['synthesize', 'brief', 'compare'].includes(command) ? 'deep_synthesis' : ['read', 'recall', 'watch'].includes(command) ? 'fast_language' : 'standard_reasoning';
  return { ids: [workflow.id], command, specialists: [specialist], tools: [...new Set(['library.retrieveEvidence', 'project.listFocus', ...tools])], workload };
}
