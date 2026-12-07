import Link from 'next/link';
import {
  getSyncState,
  listDailyPicks,
  listFocusSignals,
  listLatestBrief,
  listStoredBookmarks,
} from '../../../lib/store';
import { displayDate } from '../../../lib/presentation';
import { localDetroitDate } from '../../../lib/notification-policy';
import { selectDailyPicks, type IntelligenceBookmark } from '../../../lib/intelligence';
import { retrieveProjectRadar } from '../../../lib/library-retrieval';
import { BookmarkActions } from '../library/bookmark-actions';

export const dynamic = 'force-dynamic';

export default async function Today() {
  let items: IntelligenceBookmark[] = [];
  let focus: Awaited<ReturnType<typeof listFocusSignals>> = [];
  let state: Awaited<ReturnType<typeof getSyncState>> | null = null;
  let brief: { rendered_text?: string | null } | null = null;
  let persisted: Array<{
    bookmark_id: string; score: number; reasons: Record<string, number>;
    bookmark_pilot_bookmarks?: IntelligenceBookmark | null;
  }> = [];

  let unavailable = false;
  try {
    [items, focus, state, brief, persisted] = await Promise.all([
      listStoredBookmarks(1000) as Promise<IntelligenceBookmark[]>,
      listFocusSignals(),
      getSyncState(),
      listLatestBrief('daily'),
      listDailyPicks(localDetroitDate(new Date())),
    ]);
  } catch { unavailable = true; }

  const fallback = selectDailyPicks(items, focus, new Date(), 5);
  const radar = await retrieveProjectRadar(focus);
  const picks = persisted.length
    ? persisted.map(row => ({
        item: row.bookmark_pilot_bookmarks || items.find(item => item.id === row.bookmark_id),
        score: row.score,
        reasons: row.reasons,
      })).filter(row => row.item)
    : fallback;

  return <section className="pilot-page folio-today">
    <header className="folio-page-heading">
      <div>
        <h1>今日研究台<span className="folio-title-dot" aria-hidden="true">.</span></h1></div>
      <Link className="folio-text-link" href="/library" aria-label="Open Library">瀏覽收藏庫 <span aria-hidden="true">↗</span></Link>
    </header>
    {brief?.rendered_text && <section className="folio-brief" aria-label="今日摘要"><p>{brief.rendered_text}</p></section>}
    <section className="folio-picks" aria-labelledby="daily-picks-heading">
      <div className="folio-section-heading"><h2 id="daily-picks-heading">值得留意</h2><span>{picks.length ? `${picks.length} 則精選，從你的收藏出發` : '為今天留一點思考的空間'}</span></div>
      {picks.length ? <div className="folio-pick-layout">{picks.map((pick, index) => <article key={pick.item.id} className={index === 0 ? 'folio-pick folio-lead-pick' : 'folio-pick'}>
        <div className="folio-pick-meta"><span>{String(index + 1).padStart(2, '0')}</span><span>{pick.item.primary_category || '收藏筆記'}</span></div>
        <h3><a href={pick.item.source_url} target="_blank" rel="noreferrer">{pick.item.primary_tag || pick.item.text?.slice(0, 80) || 'Saved post'} <span aria-hidden="true">↗</span></a></h3>
        <p>{pick.item.ai_why_useful || pick.item.text?.slice(0, 150)}</p>
        <details className="folio-pick-context"><summary>精選依據</summary><p>依相關度、新鮮度及可實踐性選出，兼顧不同主題。精選分數：{Math.round((pick.score || 0) * 100)}%</p></details>
      </article>)}</div> : <section className="folio-empty folio-brief-empty">
        <span className="folio-empty-index" aria-hidden="true">01</span><div>
          <h2>{unavailable ? '先回到你的收藏。' : '下一個想法，正在醞釀。'}</h2>
          <p>{unavailable ? '暫時無法載入今日精選。你仍可前往離線收藏，接續上次的閱讀。' : '下一次同步後，這裡會從你的收藏挑出值得閱讀、試用與思考的內容。'}</p>
          <Link className="folio-primary-link" href={unavailable ? '/offline' : '/library'}>{unavailable ? '閱讀離線收藏' : '打開收藏庫'} <span aria-hidden="true">↗</span></Link>
        </div>
      </section>}
    </section>
    <div className="folio-support">
      <section className="folio-radar" aria-labelledby="radar-heading">
        <h2 id="radar-heading">Project Radar</h2>
        <p>{focus.length ? focus.slice(0, 4).map(signal => signal.label).join(' · ') : '等待你的下一個研究方向。'}</p>
        {!!focus.length && <details className="folio-focus-details"><summary>關注主題與來源</summary><p>根據最近 14 天的本機 Codex / Claude 項目與主題活動更新。</p><ul>{focus.slice(0, 6).map(signal => <li key={signal.kind + signal.label}>{signal.label} · {Math.round(signal.weight * 100)}</li>)}</ul></details>}
        {!!radar.length && <div className="folio-radar-list">{radar.map(hit => <article key={(hit.chunk_id || hit.bookmark_id) + hit.project}>
          <small>關於 {hit.project}</small><h3>{hit.title}</h3><p>{hit.reason}</p>
          <details className="folio-context-actions"><summary>下一步</summary><BookmarkActions bookmarkId={hit.bookmark_id} title={hit.title} project={hit.project || undefined} /></details>
        </article>)}</div>}
        <Link className="folio-text-link" href="/projects">查看項目 <span aria-hidden="true">↗</span></Link>
      </section>
      <aside className="folio-sync" aria-label="同步狀態">
        <h2>{process.env.BOOKMARK_PILOT_DISPLAY_NAME || (process.env.X_OWNER_USERNAME ? `@${process.env.X_OWNER_USERNAME.replace(/^@/, '')}` : 'Personal Library')}</h2>
        <p>{state?.last_success_at ? '上次同步 ' + displayDate(state.last_success_at) : unavailable ? '暫時無法取得同步狀態' : '等待同步狀態'}</p>
        <Link className="folio-text-link" href="/review">回顧研究 <span aria-hidden="true">→</span></Link>
      </aside>
    </div>
  </section>;
}
