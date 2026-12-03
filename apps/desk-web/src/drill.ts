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

export type StepState = 'not_run' | 'recorded' | 'finalized' | 'rejected_by_chain';

export type Latency =
  | { state: 'pending' }
  /** Revoked, freeze not finalized yet: real time since the revocation. */
  | { state: 'running'; seconds: number }
  /** The measured value from the record, shown at once. */
  | { state: 'measured'; seconds: number };

export interface DrillView {
  latency: Latency;
  steps: Array<{ id: string; label: string; expect: string; state: StepState; tx?: DrillTx }>;
}

function stepState(step: DrillStep | undefined): StepState {
  if (!step) return 'not_run';
  if (step.tx?.outcome === 'rejected') return 'rejected_by_chain';
  if (step.tx?.outcome === 'success') return 'finalized';
  return 'recorded';
}

/** What the drill panel shows at `nowMs`. Pure, so the counter's rules can be tested. */
export function drillView(record: DrillRecord | undefined, nowMs: number): DrillView {
  const byId = new Map((record?.steps ?? []).map((s) => [s.id, s]));
  const steps = DRILL_STEPS.map((s) => {
    const step = byId.get(s.id);
    return { ...s, state: stepState(step), ...(step?.tx ? { tx: step.tx } : {}) };
  });
  let latency: Latency = { state: 'pending' };
  if (record?.freezeLatencyMs !== undefined && record.freezeLatencyMs >= 0) {
    latency = { state: 'measured', seconds: record.freezeLatencyMs / 1000 };
  } else {
    const revokedAt = Date.parse(byId.get('ownerRevokes')?.at ?? '');
    const frozen = stepState(byId.get('freeze')) === 'finalized';
    if (Number.isFinite(revokedAt) && !frozen) {
      latency = { state: 'running', seconds: Math.max(0, (nowMs - revokedAt) / 1000) };
    }
  }
  return { latency, steps };
}
