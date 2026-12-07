import { describe, expect, it } from 'vitest';
import {
  isDetroitFiveAM,
  syncPageSize,
  syncStateFailed,
  syncStateStarted,
  syncStateSucceeded,
} from '../lib/sync';

describe('sync scheduling', () => {
  it('accepts 5am Detroit during daylight time', () => {
    expect(isDetroitFiveAM(new Date('2026-09-24T09:00:00Z'))).toBe(true);
    expect(isDetroitFiveAM(new Date('2026-09-24T10:00:00Z'))).toBe(false);
  });

  it('accepts 5am Detroit during standard time', () => {
    expect(isDetroitFiveAM(new Date('2026-12-24T10:00:00Z'))).toBe(true);
    expect(isDetroitFiveAM(new Date('2026-12-24T09:00:00Z'))).toBe(false);
  });

  it('uses a bounded page size', () => {
    expect(syncPageSize).toBe(100);
  });
});


describe('sync state bookkeeping', () => {
  const base = {
    id: 'owner',
    cursor: null,
    bootstrap_complete: true,
    last_started_at: '2026-09-24T09:00:00.000Z',
    last_completed_at: '2026-09-24T09:01:00.000Z',
    last_success_at: '2026-09-24T09:01:00.000Z',
    last_error: null,
    synced_count: 10,
  };

  it('keeps the current attempt start timestamp through success', () => {
    const started = syncStateStarted(base, '2026-09-27T09:00:00.000Z');
    const succeeded = syncStateSucceeded(started, {
      cursor: null,
      complete: true,
      finishedAt: '2026-09-27T09:00:04.000Z',
      changed: 3,
    });

    expect(succeeded.last_started_at).toBe('2026-09-27T09:00:00.000Z');
    expect(succeeded.last_success_at).toBe('2026-09-27T09:00:04.000Z');
    expect(succeeded.last_completed_at).toBe('2026-09-27T09:00:04.000Z');
    expect(succeeded.synced_count).toBe(13);
    expect(succeeded.last_error).toBeNull();
  });

  it('keeps the current attempt start timestamp through failure', () => {
    const started = syncStateStarted(base, '2026-09-27T09:00:00.000Z');
    const failed = syncStateFailed(started, 'cursor-2', new Error('boom'));

    expect(failed.last_started_at).toBe('2026-09-27T09:00:00.000Z');
    expect(failed.cursor).toBe('cursor-2');
    expect(failed.last_error).toBe('boom');
    expect(failed.last_success_at).toBe(base.last_success_at);
  });
});
