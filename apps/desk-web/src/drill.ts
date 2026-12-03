/**
 * The drill as the UI reads it. Phase 3 writes the real file (evidence/drill-<timestamp>.json);
 * until then this is the reader's expected shape, taken from the brief's description of the
 * drill: each step with its transaction and outcome, and the seconds from revocation to freeze.
 * Every field is optional, so a partial or newer file still renders what it has.
 */
export interface DrillTx {
  hash?: string;
  outcome?: 'success' | 'rejected';
  rejectReason?: string;
  explorerUrl?: string;
}

export interface DrillStep {
  id: string;
  at?: string;
  tx?: DrillTx;
  note?: string;
}

export interface DrillRecord {
  startedAt?: string;
  agentId?: string;
  freezeLatencyMs?: number;
  steps?: DrillStep[];
}

/** The six steps, in order, with the outcome each must show. */
export const DRILL_STEPS: ReadonlyArray<{ id: string; label: string; expect: string }> = [
  {
    id: 'leak',
    label: 'The agent key leaks',
    expect: 'The attacker uses it straight from the SDK, not through our apps.',
  },
  {
    id: 'attackerPays',
    label: 'Attacker pays the seller ¥100',
    expect: 'Goes through: the key is live.',
  },
  {
    id: 'ownerRevokes',
    label: 'Owner revokes the agent in the registry',
    expect: 'CIS-8004 status becomes Revoked.',
  },
  {
    id: 'freeze',
    label: 'Watcher freezes the wallet',
    expect: 'Wallet added to the KYAJPY deny list.',
  },
  {
    id: 'attackerRetries',
    label: 'Attacker repeats the same transfer',
    expect: 'Rejected by the chain.',
  },
  {
    id: 'unlisted',
    label: 'Listed wallet pays an unlisted account',
    expect: 'Rejected by the chain, even before any freeze.',
  },
];

export function asDrill(body: unknown): DrillRecord | undefined {
  return body && typeof body === 'object' ? body : undefined;
}
