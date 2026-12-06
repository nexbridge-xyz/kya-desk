/**
 * What the agent checks before it signs a payment. The issuer's controls sit on chain (the token's
 * lists) and in the Desk; these are the agent's own limits on top, so that an MCP client cannot
 * talk it into paying another recipient, another asset or more than its caps.
 */
import { toDecimalString } from '@kya-desk/kya-core';
import type { PaymentRequirements } from '@x402/core/types';
import { dayName } from './config.js';
import type { AgentSettings } from './config.js';
import { NONCE_PATTERN } from './scheme.js';

/** The Desk's view of this agent: GET /kya/agents/:id. */
export interface DeskListing {
  agentId: string;
  agentWallet: string;
  tier: number;
  status: 'active' | 'frozen' | 'offboarded';
  limits: { balanceCap: string; dailyLoad?: string; expiresAt: string };
}

export type Refusal = { ok: false; reason: string };
export type Approval = { ok: true };

/** The agent pays only while the Desk lists it as active, with its own wallet, and unexpired. */
export function checkListing(
  listing: DeskListing | undefined,
  wallet: string,
  now: Date,
): Approval | Refusal {
  if (!listing) return { ok: false, reason: 'not listed by the Desk' };
  if (listing.status !== 'active')
    return { ok: false, reason: `the Desk lists this agent as ${listing.status}` };
  if (listing.agentWallet !== wallet) {
    return { ok: false, reason: 'the Desk lists another wallet for this agent' };
  }
  if (!(Date.parse(listing.limits.expiresAt) > now.getTime())) {
    return { ok: false, reason: `the Desk approval expired at ${listing.limits.expiresAt}` };
  }
  return { ok: true };
}

export function checkOffer(
  offer: PaymentRequirements | undefined,
  settings: AgentSettings,
  self: string,
  spentToday: bigint,
): Approval | Refusal {
  const refuse = (reason: string): Refusal => ({ ok: false, reason });
  if (!offer) return refuse(`the seller offers no exact payment on ${settings.network}`);
  if (offer.scheme !== 'exact' || offer.network !== settings.network) {
    return refuse(`unexpected scheme or network: ${offer.scheme} on ${offer.network}`);
  }
  const asset = offer.asset || 'CCD';
  if (asset.toUpperCase() !== settings.asset.toUpperCase()) {
    return refuse(`the seller asks for ${asset}; this agent pays in ${settings.asset} only`);
  }
  if (!settings.payTo.includes(offer.payTo))
    return refuse(`will not pay ${offer.payTo}: not a known seller`);
  if (!/^\d+$/.test(offer.amount)) return refuse('the amount is not a whole number of units');
  const amount = BigInt(offer.amount);
  if (amount <= 0n) return refuse('the amount is zero');
  const unit = (v: bigint) => `${toDecimalString(v, settings.decimals)} ${settings.asset}`;
  if (amount > settings.maxPerPayment) {
    return refuse(
      `the price ${unit(amount)} is above the per-payment cap ${unit(settings.maxPerPayment)}`,
    );
  }
  if (spentToday + amount > settings.maxPerDay) {
    return refuse(
      `paying ${unit(amount)} would pass the daily cap ${unit(settings.maxPerDay)} (spent today, ${dayName(settings.dayTimeZone)}: ${unit(spentToday)})`,
    );
  }
  const feePayer: unknown = offer.extra?.feePayer;
  if (typeof feePayer !== 'string' || !feePayer || feePayer === self) {
    return refuse('the offer names no separate fee payer');
  }
  const nonce: unknown = offer.extra?.nonce;
  if (typeof nonce !== 'string' || !NONCE_PATTERN.test(nonce)) {
    return refuse('the offer carries no nonce for the memo');
  }
  if (!(offer.maxTimeoutSeconds > 5 && offer.maxTimeoutSeconds <= 600)) {
    return refuse('the offer has an unusual timeout');
  }
  return { ok: true };
}
