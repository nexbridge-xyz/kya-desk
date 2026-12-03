/**
 * Courtesy limits for public endpoints (badge service, MCP, indexer, wallet proxy): calls run one
 * after another and at most `perSecond` start in any second. Results can be cached for a while.
 */
export interface RateLimiter {
  schedule<T>(task: () => Promise<T>): Promise<T>;
}

export function createRateLimiter(perSecond: number): RateLimiter {
  if (!(perSecond > 0)) throw new Error('perSecond must be positive');
  const gapMs = Math.ceil(1000 / perSecond);
  let chain: Promise<unknown> = Promise.resolve();
  let lastStart = 0;
  return {
    schedule<T>(task: () => Promise<T>): Promise<T> {
      const run = async (): Promise<T> => {
        const wait = lastStart + gapMs - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        lastStart = Date.now();
        return task();
      };
      const next = chain.then(run, run);
      chain = next.catch(() => undefined);
      return next;
    },
  };
}

/** A small time-based cache. `ttlMs` of 0 disables caching. */
export class TtlCache<V> {
  private readonly entries = new Map<string, { value: V; expires: number }>();
  constructor(private readonly ttlMs: number) {}

  get(key: string): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V): void {
    if (this.ttlMs > 0) this.entries.set(key, { value, expires: Date.now() + this.ttlMs });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}
