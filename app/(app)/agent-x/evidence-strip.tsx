'use client';

import Link from 'next/link';
import { safeEvidenceUrl } from '../../../lib/agent-x/evidence-url';
import type { Evidence } from '../../../lib/agent-x/contracts';

export function EvidenceStrip({ evidence, onOpenEvidence }: { evidence: Evidence[]; onOpenEvidence?: () => void }) {
  return <div className="ax-evidence" role="region" aria-label="Retrieved evidence">{evidence.map(e => {
    const href = e.origin === 'external' ? safeEvidenceUrl(e.sourceUrl) : '/library?bookmark=' + encodeURIComponent(e.bookmarkId) + (e.startSeconds == null ? '' : '&t=' + Math.floor(e.startSeconds));
    const timestamp = e.startSeconds == null ? null : Math.floor(e.startSeconds / 60) + ':' + String(Math.floor(e.startSeconds % 60)).padStart(2, '0');
    const label = <>查看證據{timestamp ? ' @ ' + timestamp : ''} ↗</>;
    return <article className="ax-evidence-card" key={e.evidenceId}>
      <span className="ax-source-kind">{e.origin === 'library' ? '你的收藏庫' : '網頁研究'}{timestamp ? ' · ' + timestamp : ''}{e.coverage === 'partial' ? ' · 部分逐字稿／快取' : ''}</span>
      <b>{e.title}</b><p>{e.excerpt}</p><small>{e.whyRelevant}</small><code>{e.evidenceId}</code>
      <small>{e.coverage === 'analysis' ? 'AI 分析' : e.coverage === 'annotation' ? '你的筆記' : '收藏片段'} · 原帖日期：{e.publishedAt || '未提供'} · 擷取：{e.captureCoverage || 'unknown'}</small>
      {e.captureCoverage !== 'full' && <small>未提供連結文章的完整內容；影片逐字稿可能只有片段。</small>}
      {e.origin === 'library' && e.sourceUrl && safeEvidenceUrl(e.sourceUrl) && <a href={safeEvidenceUrl(e.sourceUrl)} target="_blank" rel="noopener noreferrer">原始貼文 ↗</a>}
      {href && (e.origin === 'external' ? <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>
        : <Link href={href} prefetch={false} onClick={event => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onOpenEvidence?.();
        }}>{label}</Link>)}
    </article>;
  })}</div>;
}
