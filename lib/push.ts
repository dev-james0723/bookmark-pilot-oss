import 'server-only';
import webpush from 'web-push';
import { listPushSubscriptions, markPushResult } from './store';

export type PushPayload = {
  title: string;
  body: string;
  href?: string;
  tag?: string;
};

function config() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export async function sendWebPush(payload: PushPayload) {
  const cfg = config();
  if (!cfg) return { configured: false, sent: 0, failed: 0 };

  webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  const subscriptions = await listPushSubscriptions();
  let sent = 0;
  let failed = 0;

  for (const row of subscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      }, JSON.stringify(payload), {
        TTL: 60 * 60 * 6,
        urgency: 'normal',
      });
      await markPushResult(row.endpoint, true);
      sent += 1;
    } catch (error) {
      failed += 1;
      const statusCode =
        typeof error === 'object' && error && 'statusCode' in error
          ? Number((error as { statusCode?: unknown }).statusCode)
          : 0;
      await markPushResult(
        row.endpoint,
        false,
        statusCode === 404 || statusCode === 410,
      );
    }
  }
  return { configured: true, sent, failed };
}
