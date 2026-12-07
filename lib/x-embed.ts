export function xPostId(sourceUrl: string): string | null {
  try {
    const url = new URL(sourceUrl);
    const hosts = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'];
    if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const index = parts.indexOf('status');
    const id = index >= 0 ? parts[index + 1] : undefined;
    return id && /^[0-9]{1,25}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function canonicalXPostUrl(id: string): string | null {
  return /^[0-9]{1,25}$/.test(id)
    ? 'https://x.com/i/status/' + id
    : null;
}
