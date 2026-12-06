/**
 * Per-payer limit on sponsored settles, so one payer cannot drain the sponsor's fee budget.
 * A settle attempt counts when it starts, because a transaction rejected on chain is still charged
 * its fee.
 */
export interface SettleLimitOptions {
  max: number;
  windowMs: number;
  now?: () => number;
}

export type TakeResult = { ok: true } | { ok: false; retryAfterMs: number };

export class PayerSettleLimiter {
  private readonly starts = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly o: SettleLimitOptions) {
    if (!(o.max >= 1) || !(o.windowMs >= 1)) throw new Error('max and windowMs must be positive');
    this.now = o.now ?? Date.now;
  }

  /** Records a settle for `payer` if the payer is under the limit. */
  take(payer: string): TakeResult {
    const now = this.now();
    const recent = (this.starts.get(payer) ?? []).filter((t) => t > now - this.o.windowMs);
    if (recent.length >= this.o.max) {
      const oldest = recent[0] ?? now;
      this.starts.set(payer, recent);
      return { ok: false, retryAfterMs: oldest + this.o.windowMs - now };
    }
    recent.push(now);
    this.starts.set(payer, recent);
    return { ok: true };
  }
}
