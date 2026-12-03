import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';
import { TESTNET_ACCOUNTS } from '@kya-desk/kya-core';

export const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const AGENT_A = TESTNET_ACCOUNTS['agent-a'];
export const AGENT_B = TESTNET_ACCOUNTS['agent-b'];
export const SELLER = TESTNET_ACCOUNTS.seller;
export const DESK_OPS = TESTNET_ACCOUNTS['desk-ops'];
export const ISSUER = TESTNET_ACCOUNTS.issuer;

export function requirements(over: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: 'exact',
    network: NETWORK,
    amount: '50000',
    asset: 'CCD',
    payTo: SELLER,
    maxTimeoutSeconds: 120,
    extra: { feePayer: DESK_OPS, nonce: 'n-1' },
    ...over,
  };
}

/** A payload with only the parts the policy reads; the scheme's own checks are stubbed in tests. */
export function payload(sender: string, req: PaymentRequirements = requirements()): PaymentPayload {
  return {
    x402Version: 2,
    accepted: req,
    payload: { signedTransaction: { version: 1, header: { sender } } },
  };
}
