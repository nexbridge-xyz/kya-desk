/**
 * The official x402 facilitator (`@x402/core/facilitator`) with the official Concordium `exact`
 * scheme (`@x402/concordium/exact/facilitator`), plus two hooks of our own that run before any
 * fee is spent: the sponsor policy (policy.ts) and the per-payer settle limit (limiter.ts).
 * The scheme's own nine checks, the sponsor signature, submission and finalization are unchanged.
 */
import { x402Facilitator } from '@x402/core/facilitator';
import type { Network, SchemeNetworkFacilitator, SettleResponse } from '@x402/core/types';
import type { PayerSettleLimiter } from './limiter.js';
import { assertPolicyOptions, checkSponsorPolicy, payerOf } from './policy.js';
import type { SponsorPolicyOptions } from './policy.js';

export interface FacilitatorEvent {
  at: string;
  phase: 'verify' | 'settle';
  outcome: 'refused' | 'valid' | 'invalid' | 'settled' | 'failed';
  payer?: string;
  reason?: string;
  /** Transaction hash, when one was submitted (a failed settle can have one: the fee was paid). */
  transaction?: string;
  listCheck?: string;
}

export interface BuildFacilitatorOptions {
  scheme: SchemeNetworkFacilitator;
  policy: SponsorPolicyOptions;
  limiter: PayerSettleLimiter;
  onEvent?: (event: FacilitatorEvent) => void;
  now?: () => Date;
}

export function buildFacilitator(o: BuildFacilitatorOptions): x402Facilitator {
  assertPolicyOptions(o.policy);
  const now = o.now ?? (() => new Date());
  const emit = (event: Omit<FacilitatorEvent, 'at'>): void =>
    o.onEvent?.({ at: now().toISOString(), ...event });

  const facilitator = new x402Facilitator();
  facilitator.register(o.policy.network as Network, o.scheme);

  facilitator.onBeforeVerify(async ({ paymentPayload, requirements }) => {
    const result = await checkSponsorPolicy(o.policy, paymentPayload, requirements);
    if (result.ok) return undefined;
    emit({
      phase: 'verify',
      outcome: 'refused',
      payer: payerOf(paymentPayload),
      reason: result.reason,
    });
    return { abort: true, reason: result.reason, message: result.message };
  });

  facilitator.onAfterVerify(({ paymentPayload, result }) => {
    emit({
      phase: 'verify',
      outcome: result.isValid ? 'valid' : 'invalid',
      payer: result.payer || payerOf(paymentPayload),
      ...(result.invalidReason ? { reason: result.invalidReason } : {}),
    });
    return Promise.resolve();
  });

  facilitator.onBeforeSettle(async ({ paymentPayload, requirements }) => {
    // Lists can change between verify and settle, so they are read again here.
    const result = await checkSponsorPolicy(o.policy, paymentPayload, requirements);
    if (!result.ok) {
      emit({
        phase: 'settle',
        outcome: 'refused',
        payer: payerOf(paymentPayload),
        reason: result.reason,
      });
      return { abort: true, reason: result.reason, message: result.message };
    }
    const taken = o.limiter.take(result.payer);
    if (!taken.ok) {
      const seconds = Math.ceil(taken.retryAfterMs / 1000);
      emit({
        phase: 'settle',
        outcome: 'refused',
        payer: result.payer,
        reason: 'payer_rate_limited',
      });
      return {
        abort: true,
        reason: 'payer_rate_limited',
        message: `too many sponsored settles for this payer; retry in ${seconds} s`,
      };
    }
    emit({ phase: 'settle', outcome: 'valid', payer: result.payer, listCheck: result.listCheck });
    return undefined;
  });

  facilitator.onAfterSettle(({ result }) => {
    emitSettle(emit, result);
    return Promise.resolve();
  });
  return facilitator;
}

function emitSettle(emit: (e: Omit<FacilitatorEvent, 'at'>) => void, result: SettleResponse): void {
  emit({
    phase: 'settle',
    outcome: result.success ? 'settled' : 'failed',
    ...(result.payer ? { payer: result.payer } : {}),
    ...(result.transaction ? { transaction: result.transaction } : {}),
    ...(result.errorReason ? { reason: result.errorReason } : {}),
  });
}
