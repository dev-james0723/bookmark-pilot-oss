import type { AgentXAnswer, ContextRef, Evidence } from './contracts';
import { contextRefSchema } from './contracts';
import type { LibraryStatus } from '../library-inventory';

export type Connection = { state: 'checking' | 'connected' | 'sign-in' | 'wrong-owner' | 'unavailable'; reasoningAvailable?: boolean; blocker?: string };
export function connectionError(code: string): Connection {
  if (['not-connected', 'invalid-session', 'sign-in-required'].includes(code)) return { state: 'sign-in' };
  if (code === 'owner-required') return { state: 'wrong-owner' };
  return { state: 'unavailable' };
}
export function errorMessage(code: string) {
  if (connectionError(code).state === 'sign-in') return '請先連接 Bookmark Pilot 擁有者的 X 帳戶，再向 Agent X 提問。';
  if (code === 'owner-required') return '這是私人收藏庫。請使用 Bookmark Pilot 擁有者的 X 帳戶登入。';
  if (code === 'invalid-origin') return '請在 Bookmark Pilot 正式網站重新開啟 Ask X。';
  if (code === 'invalid-input') return '未能處理這個問題。請縮短內容後再試。';
  return 'Agent X 暫時未能連線。你可以查看本機收藏，或稍後手動重試。';
}
export function cachedAnswer(evidence: Evidence[], runId: string, signIn = false,library?:LibraryStatus): AgentXAnswer {
  return { answer: evidence.length ? `本機快取找到 ${new Set(evidence.map(e=>e.bookmarkId)).size} 個相關收藏。未進行雲端推理。` : '本機快取未找到相關證據。試下加入主題、人物或英文關鍵字。', evidence, actions: [], mode: 'local-recall', limitations: signIn ? ['OWNER_SIGN_IN_REQUIRED'] : [], events: [], route: { workload: 'deterministic', provider: 'local', model: null, reason: 'Cached library recall', available: false }, run: { runId, traceId: 'local_' + runId, status: 'completed' },library:library || {loaded:0,totalStored:null,complete:false,lastSuccessAt:null,observedAt:new Date().toISOString(),stale:true,reason:'CACHED_COVERAGE_UNVERIFIED'} };
}
const DRAFT_KEY = 'bookmark-pilot:ask-x-draft';
export function saveDraft(message: string, context: ContextRef[], skill?: string) {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ message: message.slice(0, 4000), context: context.slice(0, 12), skill })); } catch { /* Storage may be disabled. */ }
}
export function takeDraft(): { message: string; context: ContextRef[]; skill?: string } | undefined {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY); sessionStorage.removeItem(DRAFT_KEY);
    if (!raw) return;
    const value = JSON.parse(raw);
    if (typeof value.message !== 'string' || !Array.isArray(value.context)) return;
    const refs = contextRefSchema.array().max(12).safeParse(value.context);
    if (!refs.success) return;
    return { message: value.message.slice(0, 4000), context: refs.data, skill: typeof value.skill === 'string' ? value.skill.slice(0,40) : undefined };
  } catch { return; }
}
