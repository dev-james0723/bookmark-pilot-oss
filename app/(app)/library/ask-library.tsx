'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { MagnifyingGlass } from '@phosphor-icons/react';
import Link from 'next/link';
import type { LibraryStatus } from '../../../lib/library-inventory';
import { useAskLibrarySession } from '../workspace-session';
import './bookmark-reader.css';

export function AskLibrary({ onOpenEvidence }: { onOpenEvidence?: (bookmarkId: string, timestampSeconds?: number | null) => void } = {}) {
  const id = useId();
  const inFlight = useRef(false);
  const composing = useRef(false);
  const { session, setSession } = useAskLibrarySession();
  const { query, summary, answeredQuery, results, library } = session;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim() || inFlight.current || composing.current) return;
    const submittedQuery = query.trim();
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/library/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: submittedQuery }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.error) {
        setError(response.status === 401 || response.status === 403
          ? '暫時未能提問，請確認登入及權限後再試。'
          : '暫時未能取得答案。問題及上一次結果已保留，可以重試。');
        return;
      }
      setSession(previous => ({ ...previous,
        summary: typeof data.answer === 'string' ? data.answer : '未找到可引用的收藏。試試另一個關鍵字。',
        results: Array.isArray(data.evidence) ? data.evidence : [], answeredQuery: submittedQuery,
        library: data.library as LibraryStatus | undefined,
      }));
    } catch {
      setError('連線中斷。問題及上一次結果已保留，連線恢復後可以重試。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <section className="ask-library pilot-ask-library" aria-labelledby={id + '-title'}>
    <div className="pilot-ask-heading">
      <h2 id={id + '-title'}>向收藏庫提問 <span>Ask Library</span></h2>
      <p id={id + '-scope'}>從全部收藏搜尋，附上可回看的來源。</p>
    </div>
    <form onSubmit={submit} aria-busy={busy}>
      <label className="pilot-visually-hidden" htmlFor={id + '-query'}>向收藏庫提問</label>
      <input id={id + '-query'} aria-describedby={id + '-scope'} value={query} maxLength={500}
        onChange={event => setSession(previous => ({ ...previous, query: event.target.value }))} onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || composing.current)) event.preventDefault(); }}
        placeholder="例如：哪些收藏提到 GSAP 導航動畫？" />
      <button className="pilot-button pilot-button-primary" type="submit" disabled={busy || !query.trim()}>
        <MagnifyingGlass size={16} aria-hidden="true" />{busy ? '搜尋中…' : error ? '重試提問' : '提問'}
      </button>
    </form>
    {error && <p className="pilot-notice is-error" role="alert">{error}</p>}
    {busy && <p className="pilot-ask-status" role="status">正在搜尋收藏及相關片段…</p>}
    {summary && <div className="pilot-ask-answer">
      {answeredQuery && <p className="pilot-answered-query">問題：{answeredQuery}</p>}
      <p className="ask-summary" role="status">{summary}</p>
    </div>}
    {library && <p className="pilot-help" role="status">已載入 {library.loaded}/{library.totalStored ?? '未知'} 篇 · 最後成功同步：{library.lastSuccessAt || '未確認'}{library.stale ? ' · 最新收藏未確認' : ''}{library.complete ? '' : ' · 收藏清單未完整讀取'}</p>}
    {!!results.length && <div className="ask-results" aria-label="回答來源">
      {results.map((row, index) => {
        const key = row.chunk_id || row.bookmark_id + index;
        const content = <>
          <b>{row.title || '未命名收藏'}</b>
          <span>{row.chunk_kind || '來源'}{row.timestamp_seconds != null ? ' · ' + Math.floor(row.timestamp_seconds / 60) + ':' + String(Math.floor(row.timestamp_seconds % 60)).padStart(2, '0') : ''}</span>
          <p>{row.excerpt}</p>
          <small>原帖日期：{row.published_at || '未提供'} · {row.chunk_kind === 'ai_summary' ? 'AI 分析' : row.chunk_kind === 'note' ? '你的筆記' : '來源片段'} · {row.capture_coverage === 'full' ? '完整擷取' : '未提供所連文章的完整內容'}</small>
          {row.why_relevant && <small>{row.why_relevant}</small>}
        </>;
        return row.internal_url?.startsWith('/') ? <Link key={key} href={row.internal_url} prefetch={false}
          onClick={event => {
            if (!onOpenEvidence || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            const target = new URL(row.internal_url!, window.location.origin);
            const seconds = target.searchParams.get('t');
            onOpenEvidence(target.searchParams.get('bookmark') || row.bookmark_id, seconds === null ? row.timestamp_seconds : Number(seconds));
          }}>{content}</Link>
          : <a key={key} href={row.source_url} target="_blank" rel="noreferrer">{content}</a>;
      })}
    </div>}
  </section>;
}