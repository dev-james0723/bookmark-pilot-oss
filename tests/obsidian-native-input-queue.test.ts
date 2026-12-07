import { describe, expect, it, vi } from 'vitest';
import { NativeInputQueue } from '../lib/obsidian-native-input-queue';
import type { NativePointer } from '../lib/obsidian-native-view-contract';

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const END = 999;
const pointer = (kind: NativePointer['kind'], values: Partial<NativePointer> = {}): NativePointer =>
  ({ lease: 'lease-a', frame: 1, kind, x: 0.25, y: 0.75, ...values });
const context = (target = 'window-a', onError = vi.fn()) =>
  ({ target, valid: () => true, onError });

function harness(pacing?: ConstructorParameters<typeof NativeInputQueue>[2]) {
  let clock = 0;
  const requests: Array<{ input: NativePointer; at: number; completion: ReturnType<typeof deferred> }> = [];
  const waiting: Array<{ count: number; completion: ReturnType<typeof deferred> }> = [];
  const queue = new NativeInputQueue(input => {
    const completion = deferred();
    requests.push({ input: { ...input, modifiers: input.modifiers && [...input.modifiers] }, at: clock, completion });
    for (const waiter of waiting) if (requests.length >= waiter.count) waiter.completion.resolve(undefined);
    return completion.promise;
  }, () => clock, pacing);
  const started = async (count: number) => {
    if (requests.length >= count) return;
    const completion = deferred();
    waiting.push({ count, completion });
    await completion.promise;
  };
  const settle = async (index: number, error?: Error) => {
    const completion = requests[index].completion;
    if (error) completion.reject(error); else completion.resolve(undefined);
    await completion.promise.catch(() => undefined);
  };
  return {
    queue, requests, started, settle,
    now: () => clock,
    setTime: (value: number) => { clock = value; },
    inputs: () => requests.map(request => request.input),
    // A terminal discrete input is an observable ordering fence. Await dispatch
    // notifications rather than sleeping or assuming a number of microtasks.
    finish: async (start = 0) => {
      for (let index = start; index < 100; index++) {
        await started(index + 1);
        const terminal = requests[index].input.frame === END;
        await settle(index);
        if (terminal) return;
      }
      throw new Error('Queue did not reach the terminal input within 100 dispatches');
    },
  };
}
function end(h: ReturnType<typeof harness>, lease = 'lease-a') {
  h.queue.enqueue(pointer('up', { frame: END, lease }), context());
}

describe('NativeInputQueue', () => {
  it.each(['one request', 'adjacent pending requests'])('chunks %s without losing ordinary wheel distance', async mode => {
    const h = harness();
    if (mode === 'one request') {
      h.queue.enqueue(pointer('wheel', { frame: 10, deltaX: 2350, deltaY: -1750 }), context());
    } else {
      h.queue.enqueue(pointer('down'), context());
      h.queue.enqueue(pointer('wheel', { frame: 10, deltaX: 600, deltaY: -350 }), context());
      h.queue.enqueue(pointer('wheel', { frame: 11, deltaX: 850, deltaY: -700 }), context());
      h.queue.enqueue(pointer('wheel', { frame: 12, deltaX: 900, deltaY: -700 }), context());
    }
    end(h);
    await h.finish();
    const wheels = h.inputs().filter(input => input.kind === 'wheel');
    expect(wheels.length).toBeGreaterThan(1);
    for (const input of wheels) {
      expect(Math.abs(input.deltaX || 0)).toBeLessThanOrEqual(1000);
      expect(Math.abs(input.deltaY || 0)).toBeLessThanOrEqual(1000);
      expect(input.frame).toBe(10);
    }
    expect(wheels.reduce((sum, input) => sum + (input.deltaX || 0), 0)).toBe(2350);
    expect(wheels.reduce((sum, input) => sum + (input.deltaY || 0), 0)).toBe(-1750);
    expect(h.inputs().at(-1)?.kind).toBe('up');
    expect(h.queue.stats.discardedWheelDistance).toBe(0);
  });

  it('keeps the earliest frame when newer wheel input merges into pending distance', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 40 }), context());
    h.setTime(450);
    h.queue.enqueue(pointer('wheel', { frame: 20, deltaY: 60 }), context());
    end(h);
    await h.finish();
    expect(h.inputs().filter(input => input.kind === 'wheel')).toEqual([
      expect.objectContaining({ frame: 10, deltaY: 100 }),
    ]);
  });

  it('expires coalesced wheel distance by its original age, not the newest event age', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 40 }), context());
    h.setTime(450);
    h.queue.enqueue(pointer('wheel', { frame: 20, deltaY: 60 }), context());
    end(h);
    h.setTime(501);
    await h.finish();
    expect(h.inputs().map(input => input.kind)).toEqual(['down', 'up']);
    expect(h.queue.stats.discardedWheelDistance).toBe(100);
  });

  it('expires unsent wheel chunks while allowing the queued release through', async () => {
    const h = harness();
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 2500 }), context());
    end(h);
    h.setTime(501);
    await h.finish();
    expect(h.inputs().map(input => input.kind)).toEqual(['wheel', 'up']);
    expect(h.inputs()[0].deltaY).toBe(1000);
    expect(h.queue.stats.discardedWheelDistance).toBe(1500);
  });

  it('bounds pending continuous groups when every target changes', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    for (let index = 0; index < 20; index++) {
      h.queue.enqueue(pointer('wheel', { frame: 10 + index, deltaY: 10 }), context('window-' + index));
      expect(h.queue.pendingCount).toBeLessThanOrEqual(16);
    }
    end(h);
    await h.finish();
    expect(h.inputs().filter(input => input.kind === 'wheel').map(input => input.frame))
      .toEqual(Array.from({ length: 16 }, (_, index) => 14 + index));
    expect(h.queue.stats.discardedWheelDistance).toBe(40);
    expect(h.queue.stats.maxPendingContinuous).toBe(16);
  });

  it('keeps only the latest adjacent move without crossing ordered barriers', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('move', { frame: 10, x: 0.1 }), context());
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.2 }), context());
    h.queue.enqueue(pointer('key', { frame: 12, key: 'ArrowLeft' }), context());
    h.queue.enqueue(pointer('move', { frame: 13, x: 0.3 }), context());
    h.queue.enqueue(pointer('move', { frame: 14, x: 0.4 }), context());
    h.queue.enqueue(pointer('wheel', { frame: 15, deltaY: 20 }), context());
    h.queue.enqueue(pointer('move', { frame: 16, x: 0.5 }), context());
    h.queue.enqueue(pointer('move', { frame: 17, x: 0.6 }), context());
    end(h);
    await h.finish();
    expect(h.inputs().map(input => [input.kind, input.frame])).toEqual([
      ['down', 1], ['move', 11], ['key', 12], ['move', 14],
      ['wheel', 15], ['move', 17], ['up', END],
    ]);
    expect(h.inputs().filter(input => input.kind === 'move').map(input => input.x)).toEqual([0.2, 0.4, 0.6]);
  });

  it('uses the latest move age and frame for the latest desired pointer position', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('move', { frame: 10, x: 0.1 }), context());
    h.setTime(450);
    h.queue.enqueue(pointer('move', { frame: 20, x: 0.8 }), context());
    end(h);
    h.setTime(700);
    await h.finish();
    expect(h.inputs().filter(input => input.kind === 'move')).toEqual([
      expect.objectContaining({ frame: 20, x: 0.8 }),
    ]);
  });

  const boundaries: Array<{ name: string; values?: Partial<NativePointer>; target?: string }> = [
    { name: 'target', target: 'window-b' },
    { name: 'lease', values: { lease: 'lease-b' } },
    { name: 'modifier', values: { modifiers: ['shift'] } },
    { name: 'horizontal direction', values: { deltaX: -20 } },
    { name: 'vertical direction', values: { deltaY: -40 } },
    { name: 'horizontal anchor', values: { x: 0.6 } },
    { name: 'vertical anchor', values: { y: 0.4 } },
  ];
  it.each(boundaries)('does not combine wheels across a $name boundary', async boundary => {
    const h = harness();
    const first = pointer('wheel', { frame: 10, deltaX: 20, deltaY: 40 });
    const second = pointer('wheel', { ...first, frame: 11, ...boundary.values });
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(first, context());
    h.queue.enqueue(second, context(boundary.target));
    end(h);
    await h.finish();
    expect(h.inputs().filter(input => input.kind === 'wheel')).toEqual([
      expect.objectContaining(first), expect.objectContaining(second),
    ]);
  });

  it('does not merge moves across a target or modifier change', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('move', { frame: 10, x: 0.1 }), context('window-a'));
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.2 }), context('window-b'));
    h.queue.enqueue(pointer('move', { frame: 12, x: 0.3, modifiers: ['shift'] }), context('window-b'));
    end(h);
    await h.finish();
    expect(h.inputs().filter(input => input.kind === 'move').map(input => input.frame)).toEqual([10, 11, 12]);
  });

  it('preserves queued up and cancel when stale continuous input is pruned', async () => {
    const h = harness();
    h.queue.enqueue(pointer('down'), context());
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 30 }), context());
    h.queue.enqueue(pointer('up', { frame: 11 }), context());
    h.queue.enqueue(pointer('move', { frame: 12 }), context());
    h.queue.enqueue(pointer('cancel', { frame: 13 }), context());
    h.setTime(700);
    end(h);
    await h.finish();
    expect(h.inputs().map(input => [input.kind, input.frame])).toEqual([
      ['down', 1], ['up', 11], ['cancel', 13], ['up', END],
    ]);
  });

  it('starts a different lease before an old request settles and ignores its late rejection', async () => {
    const h = harness();
    const oldContext = context('old-window');
    const newContext = context('new-window');
    h.queue.enqueue(pointer('down', { lease: 'old', frame: 1 }), oldContext);
    h.queue.enqueue(pointer('wheel', { lease: 'old', frame: 2, deltaY: 50 }), oldContext);
    h.queue.enqueue(pointer('up', { lease: 'old', frame: 3 }), oldContext);
    h.queue.reset();
    h.queue.enqueue(pointer('down', { lease: 'new', frame: 10 }), newContext);
    await h.started(2);
    h.queue.enqueue(pointer('wheel', { lease: 'new', frame: 11, deltaY: 30 }), newContext);
    h.queue.enqueue(pointer('up', { lease: 'new', frame: 12 }), newContext);
    await h.settle(0, new Error('old transport completed late'));
    expect(oldContext.onError).not.toHaveBeenCalled();
    expect(newContext.onError).not.toHaveBeenCalled();
    expect(h.requests).toHaveLength(2);
    // Old completion must not clear the newer generation's running state.
    h.queue.enqueue(pointer('key', { lease: 'new', frame: 13, key: 'ArrowRight' }), newContext);
    expect(h.requests).toHaveLength(2);
    end(h, 'new');
    await h.finish(1);
    expect(h.inputs().map(input => [input.lease, input.frame])).toEqual([
      ['old', 1], ['new', 10], ['new', 11], ['new', 12], ['new', 13], ['new', END],
    ]);
  });

  it.each(['success', 'failure'])('fences a same-lease reconnect until old %s settles, without replay or callback', async outcome => {
    const h = harness();
    const oldContext = context('old-window');
    const newContext = context('reconnected-window');
    h.queue.enqueue(pointer('down', { frame: 1 }), oldContext);
    h.queue.enqueue(pointer('wheel', { frame: 2, deltaY: 50 }), oldContext);
    h.queue.reset();
    h.queue.enqueue(pointer('up', { frame: 10 }), newContext);
    h.queue.enqueue(pointer('wheel', { frame: 11, deltaY: 30 }), newContext);
    end(h);
    expect(h.requests).toHaveLength(1);
    await h.settle(0, outcome === 'failure' ? new Error('uncertain old completion') : undefined);
    await h.started(2);
    expect(oldContext.onError).not.toHaveBeenCalled();
    await h.finish(1);
    expect(h.inputs().map(input => input.frame)).toEqual([1, 10, 11, END]);
    expect(newContext.onError).not.toHaveBeenCalled();
  });

  it('reports a current failure once and proceeds to release without retrying', async () => {
    const h = harness();
    const current = context();
    const error = new Error('dispatch failed');
    h.queue.enqueue(pointer('down'), current);
    end(h);
    await h.settle(0, error);
    await h.finish(1);
    expect(current.onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(h.inputs().map(input => input.kind)).toEqual(['down', 'up']);
  });
});

function pacedHarness(hz: number) {
  const interval = 1000 / hz;
  const timers: Array<{ due: number; delay: number; resume: () => void; cancelled: boolean; fired: boolean }> = [];
  const waiting: Array<{ count: number; completion: ReturnType<typeof deferred> }> = [];
  const h = harness({
    intervalMs: () => interval,
    schedule: (resume, delay) => {
      const timer = { due: h.now() + delay, delay, resume, cancelled: false, fired: false };
      timers.push(timer);
      for (const waiter of waiting) if (timers.length >= waiter.count) waiter.completion.resolve(undefined);
      return () => { timer.cancelled = true; };
    },
  });
  return {
    h, interval, timers,
    scheduled: async (count: number) => {
      if (timers.length >= count) return;
      const completion = deferred();
      waiting.push({ count, completion });
      await completion.promise;
    },
    advance: (time: number) => {
      h.setTime(time);
      for (const timer of timers) {
        if (!timer.cancelled && !timer.fired && timer.due <= time) {
          timer.fired = true; timer.resume();
        }
      }
    },
  };
}

describe('NativeInputQueue continuous input cadence', () => {
  it.each([120, 60])('starts immediately and honors the %i Hz interval after a fast acknowledgement', async hz => {
    const p = pacedHarness(hz), h = p.h;
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 10 }), context());
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0].at).toBe(0);
    h.setTime(2);
    h.queue.enqueue(pointer('wheel', { frame: 11, deltaY: 20 }), context());
    await h.settle(0);
    await p.scheduled(1);
    expect(p.timers[0].delay).toBeCloseTo(p.interval - 2);
    p.advance(p.interval - 0.01);
    expect(h.requests).toHaveLength(1);
    p.advance(p.interval);
    await h.started(2);
    expect(h.requests[1].at).toBeCloseTo(p.interval);
    expect(h.requests[1].input.deltaY).toBe(20);
    await h.settle(1);
    h.queue.reset();
  });

  it('keeps the latest pending move while waiting for the next dispatch slot', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('move', { frame: 10, x: 0.1 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.2 }), context());
    await h.settle(0); await p.scheduled(1);
    h.setTime(2);
    h.queue.enqueue(pointer('move', { frame: 12, x: 0.4 }), context());
    h.setTime(3);
    h.queue.enqueue(pointer('move', { frame: 13, x: 0.8 }), context());
    p.advance(p.interval); await h.started(2);
    expect(h.inputs().map(input => [input.frame, input.x])).toEqual([[10, 0.1], [13, 0.8]]);
    await h.settle(1); h.queue.reset();
  });

  it('accumulates wheel distance during the cadence wait without replacing its original frame', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 10 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('wheel', { frame: 11, deltaY: 20 }), context());
    await h.settle(0); await p.scheduled(1);
    h.setTime(2);
    h.queue.enqueue(pointer('wheel', { frame: 12, deltaY: 30 }), context());
    h.setTime(3);
    h.queue.enqueue(pointer('wheel', { frame: 13, deltaY: 40 }), context());
    p.advance(p.interval); await h.started(2);
    expect(h.inputs().map(input => [input.frame, input.deltaY])).toEqual([[10, 10], [11, 90]]);
    expect(h.queue.stats.discardedWheelDistance).toBe(0);
    await h.settle(1); h.queue.reset();
  });

  it('uses one shared cadence budget for wheel and move', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 10 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.8 }), context());
    await h.settle(0); await p.scheduled(1);
    expect(h.requests).toHaveLength(1);
    p.advance(p.interval); await h.started(2);
    expect(h.inputs().map(input => input.kind)).toEqual(['wheel', 'move']);
    expect(h.requests[1].at - h.requests[0].at).toBeCloseTo(p.interval);
    await h.settle(1); h.queue.reset();
  });

  it('preserves ordering and releases without adding cadence waits to discrete input', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('move', { frame: 10 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.8 }), context());
    h.queue.enqueue(pointer('up', { frame: 12 }), context());
    h.queue.enqueue(pointer('cancel', { frame: 13 }), context());
    await h.settle(0); await p.scheduled(1);
    expect(h.requests).toHaveLength(1);
    p.advance(p.interval); await h.started(2);
    await h.settle(1); await h.started(3);
    await h.settle(2); await h.started(4);
    expect(h.inputs().map(input => [input.kind, input.frame])).toEqual([
      ['move', 10], ['move', 11], ['up', 12], ['cancel', 13],
    ]);
    expect(h.requests.slice(1).map(request => request.at)).toEqual([p.interval, p.interval, p.interval]);
    expect(p.timers).toHaveLength(1);
    await h.settle(3); h.queue.reset();
  });

  it('cancels a cadence wait on reset and ignores an already queued stale timer callback', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('move', { frame: 10 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('move', { frame: 11, x: 0.8 }), context());
    await h.settle(0); await p.scheduled(1);
    const oldTimer = p.timers[0];
    h.queue.reset();
    expect(oldTimer.cancelled).toBe(true);
    h.setTime(2);
    h.queue.enqueue(pointer('move', { lease: 'new', frame: 20, x: 0.4 }), context('new-window'));
    await h.started(2);
    oldTimer.resume();
    expect(h.inputs().map(input => [input.lease, input.frame])).toEqual([['lease-a', 10], ['new', 20]]);
    expect(h.requests[1].at).toBe(2);
    await h.settle(1); h.queue.reset();
  });

  it('still fences an unresolved same-lease request across reset when pacing is enabled', async () => {
    const p = pacedHarness(120), h = p.h;
    h.queue.enqueue(pointer('move', { frame: 10 }), context());
    h.queue.enqueue(pointer('move', { frame: 11 }), context());
    h.queue.reset(); h.setTime(2);
    h.queue.enqueue(pointer('move', { frame: 20, x: 0.4 }), context('reconnected-window'));
    expect(h.requests).toHaveLength(1);
    await h.settle(0); await h.started(2);
    expect(h.inputs().map(input => input.frame)).toEqual([10, 20]);
    expect(h.requests[1].at).toBe(2);
    expect(p.timers).toHaveLength(0);
    await h.settle(1); h.queue.reset();
  });

  it.each([120, 60])('does not add another %i Hz delay after a slow acknowledgement', async hz => {
    const p = pacedHarness(hz), h = p.h;
    h.queue.enqueue(pointer('wheel', { frame: 10, deltaY: 10 }), context());
    h.setTime(1);
    h.queue.enqueue(pointer('wheel', { frame: 11, deltaY: 20 }), context());
    h.setTime(p.interval * 3);
    await h.settle(0); await h.started(2);
    expect(h.requests[1].at).toBe(p.interval * 3);
    expect(p.timers).toHaveLength(0);
    expect(h.inputs().map(input => input.deltaY)).toEqual([10, 20]);
    await h.settle(1); h.queue.reset();
  });
});
