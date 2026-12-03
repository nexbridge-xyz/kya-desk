/**
 * Reads a settled payment from the chain. The facilitator already waited for finalization; the
 * seller still reads the transaction itself and accepts only a finalized one.
 */
import { TransactionHash, TransactionStatusEnum } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { createRateLimiter } from '@kya-desk/kya-core';
import type { RateLimiter } from '@kya-desk/kya-core';
import { observePayment } from './payment.js';
import type { ObservedPayment } from './payment.js';

export interface PaymentReader {
  /** The finalized transaction, or undefined if it is not finalized within the wait. */
  read(txHash: string): Promise<ObservedPayment | undefined>;
}

export class GrpcPaymentReader implements PaymentReader {
  private readonly limiter: RateLimiter;

  constructor(
    private readonly client: ConcordiumGRPCClient,
    opts: { perSecond?: number; waitMs?: number } = {},
  ) {
    this.limiter = createRateLimiter(opts.perSecond ?? 2);
    this.waitMs = opts.waitMs ?? 30_000;
  }

  private readonly waitMs: number;

  async read(txHash: string): Promise<ObservedPayment | undefined> {
    if (!/^[0-9a-f]{64}$/i.test(txHash)) return undefined;
    const hash = TransactionHash.fromHexString(txHash);
    const deadline = Date.now() + this.waitMs;
    for (;;) {
      const status = await this.limiter.schedule(() => this.client.getBlockItemStatus(hash));
      if (status.status === TransactionStatusEnum.Finalized) {
        const { blockHash, summary } = status.outcome;
        // null: this SDK version cannot read the summary, so it cannot count as a payment.
        if (summary === null) return undefined;
        return observePayment(txHash.toLowerCase(), blockHash.toString(), summary);
      }
      if (Date.now() >= deadline) return undefined;
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }
}
