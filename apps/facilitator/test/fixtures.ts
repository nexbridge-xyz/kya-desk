import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';

export const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const AGENT_A = '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63';
export const AGENT_B = '3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp';
export const SELLER = '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2';
export const DESK_OPS = '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o';
export const ISSUER = '37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj';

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
