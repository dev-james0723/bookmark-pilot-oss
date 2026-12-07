export type DigestEmailInput = {
  variant: 'daily' | 'weekly' | 'video';
  title: string;
  summary: string;
  href: string;
  appUrl: string;
  stats?: Array<{ label: string; value: string }>;
  items?: Array<{ eyebrow?: string; title: string; note?: string }>;
};

export function renderDigestEmail(input: DigestEmailInput) {
  const appUrl = cleanUrl(input.appUrl);
  const logo = appUrl + '/brand/bookmark-pilot-mark.png';
  const title = escapeHtml(input.title);
  const summary = escapeHtml(input.summary);
  const href = escapeHtml(input.href);
  const eyebrow = input.variant === 'weekly'
    ? 'WEEKLY REVIEW'
    : input.variant === 'video'
      ? 'WATCH IT · VIDEO READY'
      : 'DAILY RESEARCH BRIEF';
  const cta = input.variant === 'weekly'
    ? 'Open weekly review'
    : input.variant === 'video'
      ? 'Open analyzed videos'
      : 'Open today';

  const stats = (input.stats ?? []).slice(0, 3).map((stat, index) =>
    '<td width="33.33%" valign="top" style="padding-top:0;padding-right:' + (index === 2 ? '0' : '8px') + ';padding-bottom:0;padding-left:0;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
        '<tr><td bgcolor="#F4F6F8" style="background-color:#F4F6F8;border-width:1px;border-style:solid;border-color:#E2E6EA;border-radius:10px;padding-top:15px;padding-right:15px;padding-bottom:14px;padding-left:15px;">' +
          '<p style="margin-top:0;margin-right:0;margin-bottom:4px;margin-left:0;font-family:Georgia,Times,serif;font-size:22px;line-height:25px;font-weight:700;color:#102B50;">' + escapeHtml(stat.value) + '</p>' +
          '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:9px;line-height:13px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:#7A8591;">' + escapeHtml(stat.label) + '</p>' +
        '</td></tr>' +
      '</table>' +
    '</td>'
  ).join('');

  const items = (input.items ?? []).slice(0, 5).map((item, index) =>
    '<tr><td style="padding-top:' + (index === 0 ? '0' : '18px') + ';padding-right:0;padding-bottom:18px;padding-left:0;border-bottom-width:1px;border-bottom-style:solid;border-bottom-color:#E7EAED;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td width="38" valign="top" style="padding-top:2px;padding-right:12px;padding-bottom:0;padding-left:0;">' +
          '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:14px;font-weight:700;color:#3B78C8;">' + String(index + 1).padStart(2, '0') + '</p>' +
        '</td>' +
        '<td valign="top" style="padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;">' +
          (item.eyebrow ? '<p style="margin-top:0;margin-right:0;margin-bottom:5px;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:9px;line-height:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#8A949E;">' + escapeHtml(item.eyebrow) + '</p>' : '') +
          '<p style="margin-top:0;margin-right:0;margin-bottom:' + (item.note ? '6px' : '0') + ';margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:21px;font-weight:700;color:#172536;">' + escapeHtml(item.title) + '</p>' +
          (item.note ? '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:19px;font-weight:400;color:#687582;">' + escapeHtml(item.note) + '</p>' : '') +
        '</td>' +
      '</tr></table>' +
    '</td></tr>'
  ).join('');

  return '<!DOCTYPE html>' +
  '<html lang="zh-Hant"><head>' +
    '<meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
    '<meta http-equiv="X-UA-Compatible" content="IE=edge">' +
    '<title>' + title + '</title>' +
  '</head>' +
  '<body style="margin:0;padding:0;background-color:#EEF1F4;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EEF1F4" style="width:100%;background-color:#EEF1F4;">' +
      '<tr><td align="center" style="padding-top:34px;padding-right:14px;padding-bottom:34px;padding-left:14px;">' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;background-color:#FFFFFF;border-width:1px;border-style:solid;border-color:#DDE2E7;border-radius:14px;">' +

          '<tr><td style="padding-top:28px;padding-right:32px;padding-bottom:24px;padding-left:32px;border-bottom-width:1px;border-bottom-style:solid;border-bottom-color:#E7EAED;">' +
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
              '<td width="52" valign="middle" style="padding-top:0;padding-right:14px;padding-bottom:0;padding-left:0;">' +
                '<img src="' + logo + '" width="48" height="48" border="0" alt="Bookmark Pilot" style="display:block;width:48px;height:48px;border-width:0;border-radius:10px;">' +
              '</td>' +
              '<td valign="middle" style="padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;">' +
                '<p style="margin-top:0;margin-right:0;margin-bottom:4px;margin-left:0;font-family:Georgia,Times,serif;font-size:23px;line-height:25px;font-weight:700;color:#102B50;">Bookmark Pilot</p>' +
                '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:8px;line-height:12px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#8A949E;">Save · Explore · Connect · Go Further</p>' +
              '</td>' +
              '<td width="24" align="right" valign="middle" style="padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;">' +
                '<span style="display:inline-block;width:8px;height:8px;background-color:#C99A5F;border-radius:8px;"></span>' +
              '</td>' +
            '</tr></table>' +
          '</td></tr>' +

          '<tr><td style="padding-top:42px;padding-right:32px;padding-bottom:16px;padding-left:32px;">' +
            '<p style="margin-top:0;margin-right:0;margin-bottom:12px;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:9px;line-height:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#3B78C8;">' + eyebrow + '</p>' +
            '<h1 style="margin-top:0;margin-right:0;margin-bottom:17px;margin-left:0;font-family:Georgia,Times,serif;font-size:38px;line-height:40px;font-weight:500;letter-spacing:-1.1px;color:#102B50;">' + title + '</h1>' +
            '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:25px;font-weight:400;color:#596775;">' + summary + '</p>' +
          '</td></tr>' +

          (stats ? '<tr><td style="padding-top:18px;padding-right:32px;padding-bottom:12px;padding-left:32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' + stats + '</tr></table></td></tr>' : '') +

          (items ? '<tr><td style="padding-top:28px;padding-right:32px;padding-bottom:8px;padding-left:32px;">' +
            '<p style="margin-top:0;margin-right:0;margin-bottom:16px;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:14px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase;color:#102B50;">What deserves attention</p>' +
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + items + '</table>' +
          '</td></tr>' : '') +

          '<tr><td style="padding-top:30px;padding-right:32px;padding-bottom:38px;padding-left:32px;">' +
            '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#102B50" style="background-color:#102B50;border-radius:7px;">' +
              '<a href="' + href + '" style="display:inline-block;padding-top:13px;padding-right:18px;padding-bottom:13px;padding-left:18px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:14px;font-weight:700;color:#FFFFFF;text-decoration:none;">' + cta + ' →</a>' +
            '</td></tr></table>' +
          '</td></tr>' +

          '<tr><td bgcolor="#F7F8F9" style="background-color:#F7F8F9;padding-top:20px;padding-right:32px;padding-bottom:20px;padding-left:32px;border-top-width:1px;border-top-style:solid;border-top-color:#E7EAED;">' +
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
              '<td valign="middle" style="padding-top:0;padding-right:16px;padding-bottom:0;padding-left:0;">' +
                '<p style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:16px;font-weight:400;color:#7A8591;">Private research desk · Read-only X sync · Built around what you are working on now.</p>' +
              '</td>' +
              '<td align="right" valign="middle" style="padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;">' +
                '<a href="' + escapeHtml(appUrl) + '/notifications" style="font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:16px;font-weight:600;color:#3B78C8;text-decoration:none;">Notification settings</a>' +
              '</td>' +
            '</tr></table>' +
          '</td></tr>' +

        '</table>' +
      '</td></tr>' +
    '</table>' +
  '</body></html>';
}

function cleanUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin;
  } catch {
    return 'http://localhost:3000';
  }
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
