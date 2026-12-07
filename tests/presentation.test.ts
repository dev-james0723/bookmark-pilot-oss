import { describe, expect, it } from 'vitest';
import { bookmarkExcerpt, displayDate } from '../lib/presentation';

describe('bookmark presentation', () => {
  it('uses compact text without inventing missing content', () => {
    expect(bookmarkExcerpt('  Hello   world\nfrom X  ', 16)).toBe('Hello world…');
    expect(bookmarkExcerpt('', 16)).toBe('No text preview available.');
  });

  it('formats valid source dates and leaves missing dates explicit', () => {
    expect(displayDate('2026-09-23T10:45:00Z')).toMatch(/2026/);
    expect(displayDate(null)).toBe('Date unavailable');
  });
});
