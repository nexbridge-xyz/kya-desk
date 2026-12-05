/**
 * The agent's own record of its payments: a hash-chained evidence log (kya-core EvidenceLog,
 * kind "payment"), evidence/agent-log.<rail>.jsonl. Only payments where money may have moved are
 * recorded: served, or paid but not served. The daily cap counts both.
 */
import { dayOf } from '@kya-desk/kya-core';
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

export function paymentsOf(log: EvidenceLog): Array<EvidenceEntry<PaymentRecord>> {
  return log.entries().filter((e) => e.kind === 'payment') as Array<EvidenceEntry<PaymentRecord>>;
}

/**
 * Sum spent in `asset` on the day of `now`, counted in `timeZone` (the issuer's day,
 * kya-core dayTimeZone: Asia/Tokyo), like every other daily limit in the demo.
 */
export function spentOn(log: EvidenceLog, asset: string, now: Date, timeZone: string): bigint {
  const day = dayOf(now, timeZone);
  return paymentsOf(log)
    .filter((e) => dayOf(e.at, timeZone) === day && e.payload.asset === asset)
    .reduce((sum, e) => sum + BigInt(e.payload.amount), 0n);
}
