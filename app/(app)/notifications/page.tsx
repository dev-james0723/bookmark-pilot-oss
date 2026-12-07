import Link from 'next/link';
import { getNotificationRules, listNotifications } from '../../../lib/store';

type NotificationRow = { id: string; href?: string; status: string; type: string; title: string; body: string; created_at: string };
import { NotificationCenterClient } from './notification-center-client';

export const dynamic = 'force-dynamic';

export default async function Notifications() {
  const [notifications, rules] = await Promise.all([
    listNotifications(40),
    getNotificationRules(),
  ]);

  return <section className="pilot-page">
    <header className="page-header">
      <div>

        <h1>通知中心</h1>
        <p>完整紀錄留喺網站；Push 只用於值得即時睇嘅內容，email 用 digest。</p>
      </div>
    </header>

    <NotificationCenterClient
      initialRules={rules}
      vapidPublicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ''}
      emailConfigured={!!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM)}
    />

    <div className="notification-list">
      {notifications.map((row: NotificationRow) => <Link prefetch={false} key={row.id} href={row.href || '/today'}
        className={'notification-item ' + (row.status === 'unread' ? 'is-unread' : '')}>
        <span>{row.type.replaceAll('_', ' ')}</span>
        <div><h3>{row.title}</h3><p>{row.body}</p></div>
        <time>{new Date(row.created_at).toLocaleDateString('en-US')}</time>
      </Link>)}
      {!notifications.length && <div className="sample-note">暫時沒有通知。</div>}
    </div>
  </section>;
}
