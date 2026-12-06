/**
 * Sponsor policy: what the facilitator checks before desk-ops spends a fee.
 *
 * This guards the sponsor's fee budget. It is NOT the KYA control. In this build x402 payments
 * are in CCD, which has no lists, so the list check reports "not applicable"; this facilitator
 * never moves KYAJPY. The KYA control is the KYAJPY contract token (CIS-2): its contract rejects
 * any KYAJPY transfer where the sender or recipient is not on the allow list, or is on the deny
 * list, whatever app or key sends it.
 *
 * PLT case: for a PLT asset the chain itself refuses such a transfer, but still includes it in a
 * block and charges its fee to the sponsor (the official facilitator reports it as
 * `finalization_failed`). So the policy reads a PLT's lists first, only to avoid paying for
 * transfers that are bound to fail. A payer who skips this facilitator and sends a PLT transfer
 * directly with the SDK meets the same lists on chain.
 */
import { AccountAddress } from '@concordium/web-sdk';
import type { TokenRail } from '@kya-desk/kya-core';
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';
import { CCD } from './config.js';

export interface SponsorPolicyOptions {
  network: string;
  /** "CCD" or a PLT token id. */
  asset: string;
  /** Recipients the sponsor pays fees for. */
  payTo: readonly string[];
  /** The sponsor's own address: it never pays a fee for itself. */
  sponsor: string;
  /** List reads for the token. Required for a PLT; CCD has no lists. */
  rail?: Pick<TokenRail, 'isAllowed' | 'isDenied'>;
}

export type ListCheck = 'passed' | 'not-applicable: CCD has no allow or deny list';

export type PolicyResult =
  | { ok: true; payer: string; listCheck: ListCheck }
  | { ok: false; reason: string; message: string };

const refuse = (reason: string, message: string): PolicyResult => ({
  ok: false,
  reason,
  message,
});

const isAddress = (value: string): boolean => {
  try {
    AccountAddress.fromBase58(value);
    return true;
  } catch {
    return false;
  }
};

/** The sender named in the transaction header of an `exact` Concordium payload, if any. */
export function payerOf(payload: PaymentPayload): string | undefined {
  const inner = payload.payload as { signedTransaction?: { header?: { sender?: unknown } } };
  const sender = inner?.signedTransaction?.header?.sender;
  return typeof sender === 'string' ? sender : undefined;
}

export function assertPolicyOptions(o: SponsorPolicyOptions): void {
  if (o.asset.toUpperCase() !== CCD && !o.rail) {
    throw new Error(`asset ${o.asset} is a PLT: the sponsor policy needs a rail to read its lists`);
  }
}

export async function checkSponsorPolicy(
  o: SponsorPolicyOptions,
  payload: PaymentPayload,
  requirements: PaymentRequirements,
): Promise<PolicyResult> {
  if (requirements.network !== o.network || payload.accepted?.network !== o.network) {
    return refuse('network_not_sponsored', `this facilitator sponsors ${o.network} only`);
  }
  const isCcd = o.asset.toUpperCase() === CCD;
  const asset = (requirements.asset ?? CCD) || CCD;
  if (isCcd ? asset.toUpperCase() !== CCD : asset !== o.asset) {
    return refuse('asset_not_sponsored', `this facilitator sponsors ${o.asset} payments only`);
  }
  if (!o.payTo.includes(requirements.payTo)) {
    return refuse('recipient_not_sponsored', 'the sponsor does not pay fees for this recipient');
  }
  const payer = payerOf(payload);
  if (!payer || !isAddress(payer)) {
    return refuse('missing_sender', 'the transaction header names no valid sender');
  }
  if (payer === o.sponsor || requirements.payTo === o.sponsor) {
    return refuse('sponsor_in_transfer', 'the sponsor is never sender or recipient');
  }
  if (isCcd) return { ok: true, payer, listCheck: 'not-applicable: CCD has no allow or deny list' };

  const rail = o.rail;
  if (!rail) return refuse('no_list_reader', 'no list reader configured for this token');
  const [payerAllowed, payToAllowed, payerDenied, payToDenied] = await Promise.all([
    rail.isAllowed(payer),
    rail.isAllowed(requirements.payTo),
    rail.isDenied(payer),
    rail.isDenied(requirements.payTo),
  ]);
  if (payerDenied) return refuse('sender_in_deny_list', `${payer} is on the ${o.asset} deny list`);
  if (payToDenied) {
    return refuse('recipient_in_deny_list', `${requirements.payTo} is on the ${o.asset} deny list`);
  }
  if (!payerAllowed) {
    return refuse('sender_not_in_allow_list', `${payer} is not on the ${o.asset} allow list`);
  }
  if (!payToAllowed) {
    return refuse(
      'recipient_not_in_allow_list',
      `${requirements.payTo} is not on the ${o.asset} allow list`,
    );
  }
  return { ok: true, payer, listCheck: 'passed' };
}
