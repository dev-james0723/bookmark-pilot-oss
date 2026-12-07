import 'server-only';
import { renderDigestEmail } from './email-template';

export async function sendDigestEmail(input: {
  to: string;
  subject: string;
  text: string;
  href?: string;
  variant?: 'daily' | 'weekly' | 'video';
  stats?: Array<{ label: string; value: string }>;
  items?: Array<{ eyebrow?: string; title: string; note?: string }>;
}) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    return { configured: false, sent: false };
  }

  const appUrl = process.env.APP_URL || 'http://localhost:3000';
  const href = input.href || appUrl;
  const html = renderDigestEmail({
    variant: input.variant || 'daily',
    title: input.subject,
    summary: input.text,
    href,
    appUrl,
    stats: input.stats,
    items: input.items,
  });

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html,
      tags: [
        { name: 'product', value: 'bookmark-pilot' },
        { name: 'digest', value: input.variant || 'daily' },
      ],
    }),
    cache: 'no-store',
  });

  if (!response.ok) {
    return { configured: true, sent: false, status: response.status };
  }
  const payload = await response.json().catch(() => ({}));
  return { configured: true, sent: true, id: payload?.id ?? null };
}
