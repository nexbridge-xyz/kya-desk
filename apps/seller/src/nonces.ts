/**
 * One-time 402 nonces with an expiry. A nonce is taken (used up) when a payment for it is
 * attempted, whatever the outcome, so a nonce can pay for at most one sale. A buyer whose attempt
 * fails asks again and gets a new nonce. In memory: a restart forgets open nonces, which only
 * means buyers ask again.
 */
import { newNonce } from '@kya-desk/kya-core';

export type TakeResult =
  | { ok: true; issuedAt: number }
  | { ok: false; reason: 'unknown_nonce' | 'expired_nonce' | 'used_nonce' };

interface Entry {
  issuedAt: number;
  expiresAt: number;
  used: boolean;
}

export class NonceStore {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(
    private readonly ttlMs: number,
    opts: { now?: () => number; maxOpen?: number } = {},
  ) {
    if (!(ttlMs > 0)) throw new Error('ttlMs must be positive');
    this.now = opts.now ?? Date.now;
    this.maxOpen = opts.maxOpen ?? 10_000;
  }

  private readonly maxOpen: number;

  issue(): { nonce: string; expiresAt: number } {
    this.prune();
    if (this.entries.size >= this.maxOpen) throw new Error('too many open nonces');
    const nonce = newNonce();
    const issuedAt = this.now();
    const expiresAt = issuedAt + this.ttlMs;
    this.entries.set(nonce, { issuedAt, expiresAt, used: false });
    return { nonce, expiresAt };
  }

  take(nonce: string): TakeResult {
    const entry = this.entries.get(nonce);
    if (!entry) return { ok: false, reason: 'unknown_nonce' };
    if (entry.used) return { ok: false, reason: 'used_nonce' };
    if (entry.expiresAt <= this.now()) return { ok: false, reason: 'expired_nonce' };
    entry.used = true;
    return { ok: true, issuedAt: entry.issuedAt };
  }

  /** Forgets expired nonces. Used ones are kept until they expire, so a replay reads "used". */
  prune(): void {
    const now = this.now();
    for (const [nonce, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(nonce);
    }
  }
}
