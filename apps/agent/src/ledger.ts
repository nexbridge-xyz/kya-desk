/**
 * The agent's own record of its payments: a hash-chained evidence log (kya-core EvidenceLog,
 * kind "payment"), evidence/agent-log.<rail>.jsonl. Only payments where money may have moved are
 * recorded: served, or paid but not served. The daily cap counts both.
 */
import type { EvidenceEntry, EvidenceLog } from '@kya-desk/kya-core';

export interface PaymentRecord {
  resource: string;
  outcome: 'served' | 'paid-not-served';
  reason?: string;
  payTo: string;
  asset: string;
  /** Smallest unit, as a decimal string. */
  amount: string;
  nonce: string;
  tx: string;
  explorerUrl: string;
}

const dayOf = (iso: string): string => iso.slice(0, 10);

export function paymentsOf(log: EvidenceLog): Array<EvidenceEntry<PaymentRecord>> {
  return log.entries().filter((e) => e.kind === 'payment') as Array<EvidenceEntry<PaymentRecord>>;
}

/** Sum spent in `asset` on the UTC day of `now`. */
export function spentOn(log: EvidenceLog, asset: string, now: Date): bigint {
  const day = dayOf(now.toISOString());
  return paymentsOf(log)
    .filter((e) => dayOf(e.at) === day && e.payload.asset === asset)
    .reduce((sum, e) => sum + BigInt(e.payload.amount), 0n);
}
