export function bookmarkExcerpt(text: string, max = 180) {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return 'No text preview available.';
  if (compact.length <= max) return compact;
  const clipped = compact.slice(0, Math.max(1, max - 1));
  const boundary = clipped.lastIndexOf(' ');
  const safe = boundary > 0 ? clipped.slice(0, boundary) : clipped;
  return safe.trimEnd() + '…';
}

export function displayDate(value: string | null | undefined) {
  if (!value || Number.isNaN(Date.parse(value))) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(value));
}
