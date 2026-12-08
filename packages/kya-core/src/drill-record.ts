/**
 * The freeze drill's record: steps, types and the freeze-time rule. Pure code with no Node
 * imports, so desk-web imports it from '@kya-desk/kya-core/drill' instead of keeping a copy.
 * The writer, DrillRecorder, lives in drill.ts.
 *
 * Freeze time is measured on chain: the finalized block time of the freeze (the deny-list
 * update) minus the finalized block time of the owner's revocation in the registry. Both
 * transaction hashes and explorer links are in the record, so the number can be checked.
 */
import type { AgentId, Address, IsoTime, TxRef } from './types.js';

/** The six steps, in order, with the outcome each must show. */
export const DRILL_STEPS = [
  {
    id: 'leak',
    label: 'The agent key leaks',
    expect: 'The attacker uses it straight from the SDK, not through our apps.',
  },
  {
    id: 'attackerPays',
    label: 'Attacker pays the seller ¥100',
    expect: 'Goes through: the key is live.',
    expectOutcome: 'success',
  },
  {
    id: 'ownerRevokes',
    label: 'Owner revokes the agent in the registry',
    expect: 'CIS-8004 status becomes Revoked.',
    expectOutcome: 'success',
  },
  {
    id: 'freeze',
    label: 'Watcher freezes the wallet',
    expect: 'Wallet added to the KYAJPY deny list.',
    expectOutcome: 'success',
  },
  {
    id: 'attackerRetries',
    label: 'Attacker repeats the same transfer',
    expect: 'Rejected by the token: the KYAJPY contract, or the chain for the PLT.',
    expectOutcome: 'rejected',
  },
  {
    id: 'unlisted',
    label: 'Listed wallet pays an unlisted account',
    expect: 'Rejected by the token, even before any freeze.',
    expectOutcome: 'rejected',
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  expect: string;
  expectOutcome?: 'success' | 'rejected';
}>;

export type DrillStepId = (typeof DRILL_STEPS)[number]['id'];

export interface DrillTx {
  hash: string;
  outcome: 'success' | 'rejected';
  rejectReason?: string;
  blockHash?: string;
  /** The finalized block's time, read from the chain. */
  blockTime?: IsoTime;
  explorerUrl: string;
}

export type DrillStepStatus = 'pending' | 'running' | 'done' | 'failed';

export interface DrillStep {
  id: DrillStepId;
  label: string;
  /** What the step must show, in words. */
  expect: string;
  /** The chain outcome the step's transaction must have, when it sends one. */
  expectOutcome?: 'success' | 'rejected';
  status: DrillStepStatus;
  startedAt?: IsoTime;
  /** When the step finished. */
  at?: IsoTime;
  tx?: DrillTx;
  /** Did the step show what it must? Set when the step finishes. */
  passed?: boolean;
  note?: string;
}

export interface DrillTxRef {
  hash: string;
  blockTime: IsoTime;
  explorerUrl: string;
}

export interface FreezeTime {
  ms: number;
  /** Seconds with three decimals, for display. */
  seconds: string;
  revocation: DrillTxRef;
  freeze: DrillTxRef;
  method: string;
}

export interface DrillRecord {
  version: 1;
  network: string;
  /** 'plt' on chain; 'fake' for a rehearsal on FakeRail, whose block times are local. */
  rail: string;
  agentId: AgentId;
  agentWallet: Address;
  startedAt: IsoTime;
  updatedAt: IsoTime;
  status: 'running' | 'complete' | 'failed';
  steps: DrillStep[];
  freezeTime?: FreezeTime;
  /** Same as freezeTime.ms; the name desk-web's first reader used. */
  freezeLatencyMs?: number;
}

/**
 * evidence/after-drill-transfers-<startedAt>.json: transfers sent by hand, outside the Desk, after a
 * drill that did not send them. Each step names the drill step it stands in for; the drill's own
 * record keeps its status. On 2026-12-07 the drill's retry was not sent (its record says failed),
 * and both transfers were sent by hand afterwards (docs/JUDGES.md, section 4).
 */
export interface AfterDrillTransfers {
  kind: 'after-drill-transfers';
  network: string;
  /** The token as the record names it, for example "CIS-2 <13260,0>". */
  token: string;
  /** The drill record these transfers follow, for example evidence/drill-2026-12-07T05-41-26-544Z.json. */
  drill: string;
  why: string;
  startedAt: IsoTime;
  /** CCD sent to a signer first, for its fees. */
  topUp?: TxRef;
  steps: Array<{
    /** The drill step this transfer stands in for. */
    id: DrillStepId;
    what: string;
    expect: string;
    passed?: boolean;
    tx?: TxRef;
  }>;
  status: string;
}

/** An after-drill record as GET /kya/drill serves it, with its file: evidence/after-drill-transfers-….json. */
export type AfterDrillTransfersFile = AfterDrillTransfers & { file: string };

const FREEZE_METHOD =
  "The freeze's finalized block time minus the revocation's finalized block time.";

export function drillTx(tx: TxRef): DrillTx {
  return {
    hash: tx.hash,
    outcome: tx.outcome,
    ...(tx.rejectReason ? { rejectReason: tx.rejectReason } : {}),
    ...(tx.blockHash ? { blockHash: tx.blockHash } : {}),
    ...(tx.finalizedAt ? { blockTime: tx.finalizedAt } : {}),
    explorerUrl: tx.explorerUrl,
  };
}

/** Freeze time from the two finalized transactions. Throws if either lacks a block time. */
export function freezeTime(revocation: DrillTx, freeze: DrillTx): FreezeTime {
  for (const [name, tx] of [
    ['revocation', revocation],
    ['freeze', freeze],
  ] as const) {
    if (tx.outcome !== 'success') throw new Error(`the ${name} transaction was rejected`);
    if (!tx.blockTime) throw new Error(`the ${name} transaction has no finalized block time`);
  }
  const ms = Date.parse(freeze.blockTime!) - Date.parse(revocation.blockTime!);
  const ref = (tx: DrillTx): DrillTxRef => ({
    hash: tx.hash,
    blockTime: tx.blockTime!,
    explorerUrl: tx.explorerUrl,
  });
  return {
    ms,
    seconds: (ms / 1000).toFixed(3),
    revocation: ref(revocation),
    freeze: ref(freeze),
    method: FREEZE_METHOD,
  };
}
