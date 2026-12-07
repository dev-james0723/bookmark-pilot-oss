'use client';
import Link from 'next/link';
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="pilot-signin"><section className="pilot-signin-card" aria-labelledby="app-error-title"><div className="pilot-brand">Bookmark Pilot</div><h1 id="app-error-title">暫時未能完成載入</h1><p>請重試，或前往這部裝置已儲存的離線收藏。</p><button type="button" className="pilot-button pilot-button-primary" onClick={reset}>重新載入</button><Link className="pilot-button" href="/offline">查看離線收藏</Link></section></main>;
}
