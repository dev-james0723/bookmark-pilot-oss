import { AgentXError, type Evidence, type ModelOutput } from './contracts';
import { safeUrl } from '../security';

export function evidenceHref(e: Evidence) {
  if (e.origin === 'external') return safeUrl(e.sourceUrl);
  return '/library?bookmark=' + encodeURIComponent(e.bookmarkId) + (e.startSeconds == null ? '' : '&t=' + Math.floor(e.startSeconds));
}

// Model-authored links are never rendered. A verbatim URL from cited evidence can
// be replaced by a source-card cue; an invented or uncited URL still fails closed.
function claimText(text: string, cited: Evidence[]) {
  const urls = /https?:\/\/[^\s<>"'`()\[\]，。；！？]+/gi;
  const normalize = (value: string) => safeUrl(value.replace(/[.,;:!?]+$/, ''));
  const known = new Set(cited.flatMap(e => [e.sourceUrl || '', ...(e.excerpt.match(urls) || [])])
    .map(normalize).filter((url): url is string => !!url));
  const sourceCue = (url: string) => {
    const normalized = normalize(url);
    if (!normalized || !known.has(normalized)) throw new AgentXError('MODEL_LINK_NOT_ALLOWED');
    return '（見收藏來源）';
  };
  const plain = text.replace(/\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label: string, url: string) => label + sourceCue(url))
    .replace(urls, sourceCue);
  if (/\]\(|javascript:|data:/i.test(plain)) throw new AgentXError('MODEL_LINK_NOT_ALLOWED');
  return plain;
}
export function enforceAnswer(output: ModelOutput, ledger: Map<string, Evidence>) {
  const evidence = new Map<string, Evidence>();
  const lines = output.claims.map(claim => {
    if (!claim.evidenceIds.length) throw new AgentXError('UNCITED_LIBRARY_CLAIM');
    for (const id of claim.evidenceIds) {
      const e = ledger.get(id); if (!e) throw new AgentXError('EVIDENCE_NOT_RETRIEVED'); evidence.set(id, e);
    }
    const text = claimText(claim.text, claim.evidenceIds.map(id => ledger.get(id)!));
    const label = claim.evidenceIds.every(id => ledger.get(id)?.origin === 'external') ? 'Current Web Research' : 'Your Library';
    return `${label}: ${text} ${claim.evidenceIds.map(id => '[' + id + ']').join(' ')}`;
  });
  return { answer: lines.join('\n\n'), evidence: [...evidence.values()] };
}
export function retrievalAnswer(evidence: Evidence[], locale = 'zh-Hant', rejectedCloudAnswer = false) {
  const zh = /zh|yue/i.test(locale);
  if (evidence.length && rejectedCloudAnswer) return zh
    ? `找到 ${evidence.length} 段收藏證據。雲端回覆未通過驗證；以下提供可核對嘅來源。`
    : `Found ${evidence.length} saved evidence excerpts. The cloud answer did not pass validation; sources are available below.`;
  return evidence.length
    ? zh ? `找到 ${evidence.length} 段收藏證據。以下係可核對嘅來源；目前只做檢索，未進行雲端推理。` : `Found ${evidence.length} saved evidence excerpts. Retrieval only; cloud reasoning did not run.`
    : zh ? '目前範圍內未找到足夠證據。試下加入人物、主題、日期或英文關鍵字。' : 'No matching saved evidence in this scope. Try a person, topic, date or English keyword.';
}
