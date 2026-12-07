import { describe, expect, it } from 'vitest';
import {
  inQuietHours,
  shouldCreateSmartAlert,
  localDetroitDate,
} from '../lib/notification-policy';

describe('notification policy', () => {
  it('handles overnight quiet hours', () => {
    expect(inQuietHours('23:00', '08:00', '23:30')).toBe(true);
    expect(inQuietHours('23:00', '08:00', '07:59')).toBe(true);
    expect(inQuietHours('23:00', '08:00', '12:00')).toBe(false);
  });

  it('only creates high relevance alerts when configured', () => {
    expect(shouldCreateSmartAlert(.82, true)).toBe(true);
    expect(shouldCreateSmartAlert(.55, true)).toBe(false);
    expect(shouldCreateSmartAlert(.55, false)).toBe(true);
  });

  it('resolves the daily key in Detroit time', () => {
    expect(localDetroitDate(new Date('2026-09-25T03:30:00Z'))).toBe('2026-09-24');
  });
});
