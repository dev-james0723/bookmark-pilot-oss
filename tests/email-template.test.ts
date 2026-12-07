import { describe, expect, it } from 'vitest';
import { renderDigestEmail } from '../lib/email-template';

describe('Bookmark Pilot email template', () => {
  it('renders the approved brand and daily CTA', () => {
    const html = renderDigestEmail({
      variant: 'daily',
      title: '每日精選已準備好',
      summary: '今日有 5 個值得睇嘅 bookmarks。',
      href: 'https://bookmarks.example.test/today',
      appUrl: 'https://bookmarks.example.test',
      stats: [
        { label: 'Daily picks', value: '5' },
        { label: 'Focus', value: 'D Festival' },
      ],
    });
    expect(html).toContain('/brand/bookmark-pilot-mark.png');
    expect(html).toContain('Bookmark Pilot');
    expect(html).toContain('Open today');
    expect(html).toContain('D Festival');
  });

  it('escapes dynamic user-facing content', () => {
    const html = renderDigestEmail({
      variant: 'weekly',
      title: '<script>alert(1)</script>',
      summary: '<b>unsafe</b>',
      href: 'https://bookmarks.example.test/review',
      appUrl: 'https://bookmarks.example.test',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;b&gt;unsafe&lt;/b&gt;');
  });
});
