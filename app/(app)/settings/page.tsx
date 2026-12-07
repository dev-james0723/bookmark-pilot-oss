import Link from 'next/link';
import { LockKey, ShieldCheck, XLogo, InstagramLogo, ArrowUpRight } from '@phosphor-icons/react/dist/ssr';
import { XConnectionCard } from './x-connection-card';
import { SocialIntelligenceFeedCard } from './social-feed-card';
import { XMonitoringConsentCard } from './x-monitoring-consent-card';

type SettingsPageProps = {
  searchParams: Promise<{ x?: string | string[] }>;
};

export default async function Settings({ searchParams }: SettingsPageProps) {
  const params = await searchParams;
  const xState = Array.isArray(params.x) ? params.x[0] : params.x;
  const initialMessage =
    xState === 'connected'
      ? '主要 X 帳戶已授權。'
      : xState==='second-account-linked'
        ? '第二個 X 帳戶已授權並保存到獨立同步佇列。'
        : xState
          ? `Connection status: ${xState}`
        : '';

  const appUrl = process.env.APP_URL;
  const callbackUrl = appUrl
    ? new URL('/api/x/callback', appUrl).toString()
    : '/api/x/callback';

  return (
    <section className="pilot-page">
      <header className="page-header">
        <div className="page-heading">

          <h1>連接資料來源</h1>
          <p className="page-deck">
            Bookmark Pilot 透過同一個 X Developer App 分別授權最多兩個 X 帳戶，每個帳戶擁有獨立同步紀錄，只要求讀取自己的書籤。連接、
            測試讀取同斷開全部保留喺同一個地方。Instagram Saved 透過本機 Instagrapi connector 接入。
          </p>
        </div>
      </header>

      <XConnectionCard
        importEnabled={process.env.X_MANUAL_IMPORT_ENABLED === 'true'}
        callbackUrl={callbackUrl}
        initialMessage={initialMessage}
      />
      <article className="source-card">
        <div className="source-card-main"><div className="settings-logo" aria-hidden="true"><InstagramLogo size={28}/></div><div><p className="micro-label">Saved Collections</p><h2>Instagram</h2><p>使用 Instagrapi 直接讀取 Saved Collections，登入憑證留喺本機；JSON 只作備份。</p></div></div>
        <div className="connection-row"><Link className="primary-action" href="/collections#instagram-saved-title">管理 Instagram 收藏 <ArrowUpRight size={15} aria-hidden="true"/></Link></div>
      </article>
      <SocialIntelligenceFeedCard />
      <XMonitoringConsentCard />

      <section className="setup-steps">
        <div className="section-heading">
          <div>

            <h2>由授權到第一次讀取</h2>
          </div>
          <p>Connect 同 bookmark import 分開驗證，避免一連接就意外產生 API 讀取成本。</p>
        </div>

        <div className="step-grid">
          <article>
            <span>01</span>
            <LockKey size={20} />
            <h3>Authorize securely</h3>
            <p>OAuth 2.0 + PKCE，只要求 read-only bookmark scopes。</p>
          </article>
          <article>
            <span>02</span>
            <ShieldCheck size={20} />
            <h3>Verify the owner</h3>
            <p>先授權原本 Owner 帳戶，第二個帳戶只能由已核實 Owner 另行啟動 OAuth 連接。</p>
          </article>
          <article>
            <span>03</span>
            <XLogo size={20} />
            <h3>Test a small import</h3>
            <p>手動開啟讀取後，先測最多 10 個 bookmarks，再決定後續同步。</p>
          </article>
        </div>
      </section>
    </section>
  );
}
