/**
 * The freeze drill's record: what desk-web shows, and what anyone can check on the explorer.
 *
 * The drill runner writes the record to `evidence/drill-<startedAt>.json` after every change,
 * so the UI can follow the drill live. Each write replaces the whole file atomically (a temporary
 * file, then a rename), so a reader never sees half a record.
 *
 * Freeze time is measured on chain: the finalized block time of the freeze (the deny-list
 * update) minus the finalized block time of the owner's revocation in the registry. Both
 * transaction hashes and explorer links are in the record, so the number can be checked.
 *
 * The shape started from desk-web's reader (apps/desk-web/src/drill.ts); every field that reader
 * uses keeps its name and meaning.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths.js';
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
    expect: 'Rejected by the chain.',
    expectOutcome: 'rejected',
  },
  {
    id: 'unlisted',
    label: 'Listed wallet pays an unlisted account',
    expect: 'Rejected by the chain, even before any freeze.',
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

const fileTime = (iso: string): string => iso.replace(/[:.]/g, '-');

/** evidence/drill-<startedAt>.json, with ':' and '.' in the time replaced by '-'. */
export const drillFilePath = (startedAt: IsoTime, dir = path.join(REPO_ROOT, 'evidence')): string =>
  path.join(dir, `drill-${fileTime(startedAt)}.json`);

/** Writes the drill record after every change, so a reader can follow the drill live. */
export class DrillRecorder {
  readonly file: string;
  private readonly r: DrillRecord;
  private readonly now: () => Date;

  constructor(o: {
    network: string;
    rail: string;
    agentId: AgentId;
    agentWallet: Address;
    file?: string;
    now?: () => Date;
  }) {
    this.now = o.now ?? (() => new Date());
    const startedAt = this.now().toISOString();
    this.file = o.file ?? drillFilePath(startedAt);
    this.r = {
      version: 1,
      network: o.network,
      rail: o.rail,
      agentId: o.agentId,
      agentWallet: o.agentWallet,
      startedAt,
      updatedAt: startedAt,
      status: 'running',
      steps: DRILL_STEPS.map((s) => ({ ...s, status: 'pending' })),
    };
    this.write();
  }

  record(): Readonly<DrillRecord> {
    return this.r;
  }

  start(id: DrillStepId, note?: string): void {
    const s = this.step(id);
    s.status = 'running';
    s.startedAt = this.now().toISOString();
    if (note) s.note = note;
    this.write();
  }

  /** Finishes a step. With a transaction, the step passes when its outcome is the expected one. */
  finish(id: DrillStepId, result: { tx?: TxRef; note?: string; passed?: boolean } = {}): DrillStep {
    const s = this.step(id);
    if (result.tx) s.tx = drillTx(result.tx);
    if (result.note) s.note = result.note;
    s.passed = result.passed ?? (s.expectOutcome && s.tx ? s.tx.outcome === s.expectOutcome : true);
    s.status = s.passed ? 'done' : 'failed';
    s.at = this.now().toISOString();
    const revoke = this.step('ownerRevokes').tx;
    const freeze = this.step('freeze').tx;
    if ((id === 'ownerRevokes' || id === 'freeze') && revoke && freeze) {
      this.r.freezeTime = freezeTime(revoke, freeze);
      this.r.freezeLatencyMs = this.r.freezeTime.ms;
    }
    this.write();
    return s;
  }

  fail(id: DrillStepId, reason: string): void {
    const s = this.step(id);
    s.status = 'failed';
    s.passed = false;
    s.note = reason;
    s.at = this.now().toISOString();
    this.r.status = 'failed';
    this.write();
  }

  /** Ends the drill: complete when every step passed, failed otherwise. */
  end(): Readonly<DrillRecord> {
    this.r.status = this.r.steps.every((s) => s.passed === true) ? 'complete' : 'failed';
    this.write();
    return this.r;
  }

  private step(id: DrillStepId): DrillStep {
    const s = this.r.steps.find((x) => x.id === id);
    if (!s) throw new Error(`unknown drill step: ${id}`);
    return s;
  }

  private write(): void {
    this.r.updatedAt = this.now().toISOString();
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.r, null, 2) + '\n');
    renameSync(tmp, this.file);
  }
}
