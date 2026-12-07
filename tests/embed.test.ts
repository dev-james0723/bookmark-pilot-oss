import { describe, expect, it } from 'vitest';
import { canonicalXPostUrl, xPostId } from '../lib/x-embed';

describe('X embed source validation', () => {
  it('accepts canonical x.com status URLs', () => {
    expect(xPostId('https://x.com/i/status/2099872546971599053'))
      .toBe('2099872546971599053');
    expect(canonicalXPostUrl('2099872546971599053'))
      .toBe('https://x.com/i/status/2099872546971599053');
  });

  it('rejects non-X and malformed post sources', () => {
    expect(xPostId('https://example.com/status/123')).toBeNull();
    expect(xPostId('javascript:alert(1)')).toBeNull();
    expect(xPostId('https://x.com/i/status/not-a-number')).toBeNull();
  });
});
