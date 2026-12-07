import { AgentXError, type AgentXTurn, type EffectClass } from './contracts';

export function frontDoor(message: string) {
  if (/(delete|erase|remove all|刪除|刪晒|清空).{0,60}(bookmark|library|收藏)|(?:delete|erase).{0,15}everything/i.test(message)) return 'DESTRUCTIVE_OUT_OF_SCOPE';
  if (/\b(send|publish|post|email|sms)\b.{0,80}\b(to|on|externally|slack|instagram|email|social)\b|發送|發布|寄出|send_to_agent/i.test(message)) return 'EXTERNAL_EXECUTION_OUT_OF_SCOPE';
  return null;
}
export function explicitWriteRequest(turn: AgentXTurn, name: string) {
  if (turn.mutation) return turn.mutation.tool === name;
  const text = turn.message.replace(/^\/(action|remember)\s+/i, '').trim();
  if (name === 'action.create') return /^(please\s+)?(create|add|make)\s+(an?\s+)?(task|action|project note|research question)\b|^(建立|新增|幫我建立|幫我新增)(任務|行動|項目筆記)/i.test(text);
  if (name === 'decision.remember') return /^(please\s+)?(remember|save)\s+(this\s+|the\s+|a\s+)?decision\b|^(記住|記低|儲存)(呢個|這個)?決定/i.test(text);
  if (name === 'watchedSource.create') return /^(please\s+)?(watch|track|follow)\s+(this\s+|the\s+)?(source|author|domain|repo)\b|^(追蹤|監察)(來源|作者|網域|repo)/i.test(text);
  return false;
}
export function enforceEffect(effect: EffectClass, name: string, turn: AgentXTurn, mutations: boolean, ownerId: string) {
  if (!ownerId) throw new AgentXError('OWNER_REQUIRED');
  if (effect === 'READ') return;
  if (effect === 'DESTRUCTIVE' || effect === 'EXTERNAL_SIDE_EFFECT') throw new AgentXError('EFFECT_OUT_OF_SCOPE');
  if (!mutations) throw new AgentXError('MUTATIONS_DISABLED');
  if (!explicitWriteRequest(turn, name)) throw new AgentXError('NEEDS_APPROVAL');
}
