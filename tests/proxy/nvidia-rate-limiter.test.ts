import { describe, expect, test } from 'bun:test';
import { NimRateLimiter, parseRetryAfterMs } from '../../scripts/nvidia/rate-limiter.js';

describe('nvidia proxy rate limiter', () => {
  test('parses Retry-After numeric seconds and HTTP dates', () => {
    const now = Date.UTC(2026, 11, 13, 12, 0, 0);
    expect(parseRetryAfterMs('5', now, 60_000)).toBe(5000);
    expect(parseRetryAfterMs('120', now, 60_000)).toBe(60_000);
    expect(parseRetryAfterMs('Wed, 13 Dec 2026 12:00:08 GMT', now, 60_000)).toBe(8000);
    expect(parseRetryAfterMs('invalid', now, 60_000)).toBeNull();
  });

  test('caps max concurrent upstream calls', async () => {
    const limiter = new NimRateLimiter(
      { maxConcurrent: 2, minIntervalMs: 0, maxRpm: 100, maxRetries: 0 },
      { sleep: async () => {} }
    );
    let active = 0;
    let maxActive = 0;

    const tasks = Array.from({ length: 6 }, (_, i) =>
      limiter.execute(async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return new Response(`ok-${i}`, { status: 200 });
      })
    );

    const results = await Promise.all(tasks);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(limiter.getStats().inFlight).toBe(0);
    expect(limiter.getStats().queued).toBe(0);
  });

  test('retries 429 with Retry-After and shares global cooldown', async () => {
    let clock = 1_000_000;
    const sleeps: number[] = [];
    const limiter = new NimRateLimiter(
      { maxConcurrent: 2, minIntervalMs: 0, maxRpm: 100, maxRetries: 2, baseBackoffMs: 1000, maxBackoffMs: 30_000, jitterRatio: 0 },
      {
        now: () => clock,
        sleep: async (ms) => {
          sleeps.push(ms);
          clock += ms;
        },
        random: () => 0,
      }
    );

    let calls = 0;
    const res = await limiter.execute(async () => {
      calls++;
      if (calls === 1) {
        return new Response(JSON.stringify({ status: 429 }), {
          status: 429,
          headers: { 'Retry-After': '3' },
        });
      }
      return new Response('{"ok":true}', { status: 200 });
    });

    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(sleeps).toContain(3000);
    const stats = limiter.getStats();
    expect(stats.total429s).toBe(1);
    expect(stats.retries).toBe(1);
    expect(stats.retriedSuccesses).toBe(1);
  });

  test('enforces minIntervalMs and maxRpm pacing', async () => {
    let clock = 10_000;
    const dispatchTimes: number[] = [];
    const limiter = new NimRateLimiter(
      { maxConcurrent: 1, minIntervalMs: 500, maxRpm: 2, maxRetries: 0 },
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      }
    );

    for (let i = 0; i < 3; i++) {
      await limiter.execute(async () => {
        dispatchTimes.push(clock);
        return new Response('ok', { status: 200 });
      });
    }

    expect(dispatchTimes[1]! - dispatchTimes[0]!).toBeGreaterThanOrEqual(500);
    // 3rd call must wait until 60_000ms window frees oldest slot
    expect(dispatchTimes[2]! - dispatchTimes[0]!).toBeGreaterThanOrEqual(60_000);
  });

  test('abort signal cancels queued waiter without leaking slots', async () => {
    const limiter = new NimRateLimiter(
      { maxConcurrent: 1, minIntervalMs: 0, maxRpm: 100, maxRetries: 0 },
      { sleep: async () => {} }
    );

    let releaseFirst!: () => void;
    const first = limiter.execute(
      () =>
        new Promise<Response>((resolve) => {
          releaseFirst = () => resolve(new Response('first', { status: 200 }));
        })
    );

    const ac = new AbortController();
    const second = limiter.execute(async () => new Response('second', { status: 200 }), { signal: ac.signal });
    ac.abort(new DOMException('Client closed', 'AbortError'));

    await expect(second).rejects.toThrow();
    releaseFirst();
    await expect(first).resolves.toBeInstanceOf(Response);
    expect(limiter.getStats().inFlight).toBe(0);
    expect(limiter.getStats().aborted).toBe(1);
  });
});
