import { describe, expect, it, vi } from 'vitest';
import { validWorkerBearer } from '../lib/video-worker-auth';

describe('video worker bearer auth', () => {
  it('accepts the exact bearer secret', () => {
    expect(validWorkerBearer('Bearer abc123', 'abc123')).toBe(true);
  });

  it('rejects a missing header', () => {
    expect(validWorkerBearer(null, 'abc123')).toBe(false);
  });

  it('rejects an empty header', () => {
    expect(validWorkerBearer('', 'abc123')).toBe(false);
  });

  it('rejects the bare secret without the Bearer scheme', () => {
    expect(validWorkerBearer('abc123', 'abc123')).toBe(false);
  });

  it('rejects a wrong bearer secret', () => {
    expect(validWorkerBearer('Bearer abc124', 'abc123')).toBe(false);
    expect(validWorkerBearer('Bearer abc1234', 'abc123')).toBe(false);
  });

  it('rejects everything when the expected secret is unset or empty', () => {
    expect(validWorkerBearer('Bearer ', '')).toBe(false);
    expect(validWorkerBearer('Bearer abc123', undefined)).toBe(false);
  });
});

describe('video worker routes reject bad auth before store access', () => {
  const routes = {
    claim: () => import('../app/api/video-worker/claim/route'),
    complete: () => import('../app/api/video-worker/complete/route'),
    fail: () => import('../app/api/video-worker/fail/route'),
  };

  for (const [name, load] of Object.entries(routes)) {
    it(`${name} returns 401 without calling the store`, async () => {
      process.env.VIDEO_WORKER_SECRET = 'abc123';
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      try {
        const { POST } = await load();
        const response = await POST(new Request('http://localhost/api/video-worker/' + name, {
          method: 'POST',
          headers: { authorization: 'Bearer wrong', 'x-worker-id': 'w1' },
          body: JSON.stringify({ bookmark_id: '1' }),
        }) as never);
        expect(response.status).toBe(401);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
        delete process.env.VIDEO_WORKER_SECRET;
      }
    });
  }
});
