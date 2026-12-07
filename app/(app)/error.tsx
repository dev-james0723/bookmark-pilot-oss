'use client';
import Link from 'next/link';
export default function WorkspaceError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <section className="pilot-page" aria-labelledby="workspace-error-title">
    <header className="page-header" role="alert"><div><h1 id="workspace-error-title">暫時無法顯示這個頁面</h1><p>你可以重試，或查看這部裝置上的離線收藏。</p></div></header>
    <div className="pilot-section"><div className="pilot-action-buttons"><button type="button" className="pilot-button pilot-button-primary" onClick={reset}>重新載入</button><Link className="pilot-button" href="/offline">開啟離線收藏</Link><Link className="pilot-button" href="/library">返回收藏庫</Link></div></div>
  </section>;
}
