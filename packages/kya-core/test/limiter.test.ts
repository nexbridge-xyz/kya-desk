import { describe, expect, it } from 'vitest';
import { TtlCache, createRateLimiter } from '../src/index.js';

describe('public endpoint courtesy', () => {
  it('starts at most N calls per second, in order', async () => {
    const limiter = createRateLimiter(10); // 100 ms apart
    const starts: number[] = [];
    const t0 = Date.now();
    await Promise.all(
      [0, 1, 2, 3].map((i) =>
        limiter.schedule(() => {
          starts.push(Date.now() - t0);
          return Promise.resolve(i);
        }),
      ),
    );
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(95);
    }
  });

  it('keeps going after a failed call', async () => {
    const limiter = createRateLimiter(50);
    await expect(limiter.schedule(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(limiter.schedule(() => Promise.resolve(7))).resolves.toBe(7);
  });

  it('expires cached values', async () => {
    const cache = new TtlCache<number>(30);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    await new Promise((r) => setTimeout(r, 40));
    expect(cache.get('a')).toBeUndefined();
  });
});
