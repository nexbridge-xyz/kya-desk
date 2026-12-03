/**
 * The drill panel's rules, on kya-core's DrillRecord (read from the Desk).
 *
 * Only types come from kya-core: its drill module writes files with node:fs, so its values
 * cannot go into the browser bundle. The step labels below are checked against kya-core's
 * DRILL_STEPS by a unit test, so they cannot drift.
 */
import type { DrillRecord, DrillStep, DrillStepId } from '@kya-desk/kya-core';

export type { DrillRecord };

/** Shown before any drill record exists. A record carries its own labels. */
export const DRILL_STEPS: ReadonlyArray<{ id: DrillStepId; label: string; expect: string }> = [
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

export type StepState =
  'not_run' | 'running' | 'finalized' | 'rejected_by_chain' | 'done' | 'failed';

export type Latency =
  | { state: 'pending' }
  /** Revoked, freeze not finalized: wall-clock time since the revocation. Shown small and gray. */
  | { state: 'elapsed'; seconds: number }
  /** Freeze block time minus revocation block time, from the record. Shown at once, large. */
  | { state: 'measured'; seconds: number; revocationTx: string; freezeTx: string };

export interface StepView {
  id: string;
  label: string;
  expect: string;
  state: StepState;
  passed?: boolean;
  tx?: DrillStep['tx'];
}

export interface DrillView {
  latency: Latency;
  steps: StepView[];
}

function stepState(step: DrillStep): StepState {
  if (step.status === 'pending') return 'not_run';
  if (step.status === 'running') return 'running';
  if (step.status === 'failed') return 'failed';
  if (step.tx?.outcome === 'rejected') return 'rejected_by_chain';
  if (step.tx?.outcome === 'success') return 'finalized';
  return 'done';
}

/** What the drill panel shows at `nowMs`. Pure, so the clock's rules can be tested. */
export function drillView(record: DrillRecord | null | undefined, nowMs: number): DrillView {
  if (!record) {
    return {
      latency: { state: 'pending' },
      steps: DRILL_STEPS.map((s) => ({ ...s, state: 'not_run' })),
    };
  }
  const steps = record.steps.map((s) => ({
    id: s.id,
    label: s.label,
    expect: s.expect,
    state: stepState(s),
    ...(s.passed !== undefined ? { passed: s.passed } : {}),
    ...(s.tx ? { tx: s.tx } : {}),
  }));
  const ft = record.freezeTime;
  if (ft) {
    return {
      steps,
      latency: {
        state: 'measured',
        seconds: Number(ft.seconds),
        revocationTx: ft.revocation.hash,
        freezeTx: ft.freeze.hash,
      },
    };
  }
  const revoke = record.steps.find((s) => s.id === 'ownerRevokes');
  const freeze = record.steps.find((s) => s.id === 'freeze');
  // From the revocation's block time when known, else from when the step finished.
  const from = Date.parse(revoke?.tx?.blockTime ?? revoke?.at ?? '');
  const waiting =
    record.status === 'running' &&
    revoke?.status === 'done' &&
    freeze?.status !== 'done' &&
    freeze?.status !== 'failed';
  if (waiting && Number.isFinite(from)) {
    return { steps, latency: { state: 'elapsed', seconds: Math.max(0, (nowMs - from) / 1000) } };
  }
  return { steps, latency: { state: 'pending' } };
}
