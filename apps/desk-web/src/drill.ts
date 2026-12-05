/**
 * The drill panel's rules, on kya-core's drill record (read from the Desk). The steps and types
 * come from @kya-desk/kya-core/drill, which has no Node imports, so it can go in the browser bundle.
 */
import { DRILL_STEPS } from '@kya-desk/kya-core/drill';
import type { DrillRecord, DrillStep } from '@kya-desk/kya-core/drill';

export { DRILL_STEPS };
export type { DrillRecord };

/**
 * A step's badge, for display only (the record's stored values stay). A rejection names who
 * refused it, from the recorded outcome: the token contract (RejectedReceive) or the chain.
 */
export type StepState =
  | 'not_run'
  | 'running'
  | 'finalized'
  | 'rejected_by_contract'
  | 'rejected_on_chain'
  | 'done'
  | 'failed';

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
  if (step.tx?.outcome === 'rejected')
    return contractRejection(step.tx.rejectReason) ? 'rejected_by_contract' : 'rejected_on_chain';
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

/**
 * The drill's wording follows the rail, like the list labels. On the contract token the token
 * contract rejects the frozen wallet's KYAJPY transfers; on a PLT the chain does. Either way the
 * wallet can still move CCD, so the copy names KYAJPY transfers only.
 */
export function drillCopy(rail: string | undefined): {
  subtitle: string;
  expect: Partial<Record<string, string>>;
} {
  if (rail === 'cis2') {
    return {
      subtitle:
        "The attacker holds the agent's private key. After the owner revokes the agent, the token contract rejects the wallet's KYAJPY transfers on chain, in any app.",
      expect: {
        freeze: "Wallet added to the contract token's deny list.",
        // Before the step runs only: once it has an outcome, rejectionLine() reads the record.
        attackerRetries: 'Rejected on chain by the token contract.',
        unlisted: 'Rejected on chain by the token contract, even before any freeze.',
      },
    };
  }
  return {
    subtitle:
      "The attacker holds the agent's private key. After the owner revokes the agent, the chain rejects the wallet's KYAJPY transfers, in any app.",
    expect: {},
  };
}

/** Reasons for the KYAJPY contract's error codes, when the record does not name them. */
const CONTRACT_CODES: Partial<Record<string, string>> = {
  '-6': 'sender in deny list',
  '-9': 'recipient not in allow list',
};

/**
 * The status line of a rejected step, from its recorded outcome (never from the record's stored
 * expected text). A contract rejection (RejectedReceive, written by kya-core as "contract <i,s>
 * rejected <entrypoint> with code <n> (...)") reads "Rejected by the token contract: <reason>";
 * any other rejection reads "Rejected on chain: <reason>".
 */
/** A RejectedReceive as kya-core writes it: "contract <i,s> rejected <entrypoint> with code <n> (...)". */
function contractRejection(
  reason: string | undefined,
): { code: string; named?: string } | undefined {
  const m = reason
    ? /^contract <\d+,\d+> rejected \S+ with code (-?\d+)(?: \((.*)\))?$/.exec(reason.trim())
    : null;
  if (!m) return undefined;
  const named = /"reason":"([^"]+)"/.exec(m[2] ?? '')?.[1];
  return { code: m[1]!, ...(named ? { named } : {}) };
}

export function rejectionLine(
  tx: Pick<NonNullable<DrillStep['tx']>, 'outcome' | 'rejectReason'>,
): string | undefined {
  if (tx.outcome !== 'rejected') return undefined;
  const c = contractRejection(tx.rejectReason);
  if (c)
    return `Rejected by the token contract: ${CONTRACT_CODES[c.code] ?? c.named ?? `code ${c.code}`}.`;
  const raw = tx.rejectReason?.trim();
  return raw ? `Rejected on chain: ${raw}.` : 'Rejected on chain.';
}

/** The line under a step's label: the recorded outcome when rejected, else the rail's copy. */
export function stepLine(step: StepView, rail: string | undefined): string {
  return (step.tx && rejectionLine(step.tx)) ?? drillCopy(rail).expect[step.id] ?? step.expect;
}
