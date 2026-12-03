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
import { DRILL_STEPS, drillTx, freezeTime } from './drill-record.js';
import type { DrillRecord, DrillStep, DrillStepId } from './drill-record.js';
import type { AgentId, Address, IsoTime, TxRef } from './types.js';

export * from './drill-record.js';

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
