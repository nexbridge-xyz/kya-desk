/** The drill panel's rules on kya-core's record: step states, and the two clocks. */
import { DRILL_STEPS as CORE_STEPS } from '@kya-desk/kya-core';
import type { DrillRecord, DrillStep } from '@kya-desk/kya-core';
import { describe, expect, it } from 'vitest';
import { DRILL_STEPS, drillView } from '../src/drill.js';

const REVOKED = '2026-12-05T03:00:00.000Z';
const t = (ms: number) => Date.parse(REVOKED) + ms;
const tx = (hash: string, outcome: 'success' | 'rejected', blockTime?: string) => ({
  hash,
  outcome,
  ...(blockTime ? { blockTime } : {}),
  explorerUrl: `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${hash}`,
});

function record(
  over: Partial<Record<string, Partial<DrillStep>>> = {},
  extra: Partial<DrillRecord> = {},
): DrillRecord {
  return {
    version: 1,
    network: 'testnet',
    rail: 'plt',
    agentId: '8f06000000000000',
    agentWallet: '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63',
    startedAt: '2026-12-05T02:59:00.000Z',
    updatedAt: REVOKED,
    status: 'running',
    steps: CORE_STEPS.map((s) => ({ ...s, status: 'pending' as const, ...over[s.id] })),
    ...extra,
  };
}

describe('drillView', () => {
  it('keeps its fallback labels identical to kya-core', () => {
    expect(DRILL_STEPS).toEqual(CORE_STEPS.map(({ id, label, expect }) => ({ id, label, expect })));
  });

  it('shows six steps not run, and no clock, before any drill', () => {
    const v = drillView(null, t(0));
    expect(v.latency).toEqual({ state: 'pending' });
    expect(v.steps.map((s) => [s.id, s.state])).toEqual(DRILL_STEPS.map((s) => [s.id, 'not_run']));
  });

  it('runs the elapsed clock from the revocation block time while the freeze is pending', () => {
    const r = record({
      ownerRevokes: {
        status: 'done',
        at: '2026-12-05T03:00:02.000Z',
        tx: tx('aa'.repeat(32), 'success', REVOKED),
      },
      freeze: { status: 'running' },
    });
    expect(drillView(r, t(0)).latency).toEqual({ state: 'elapsed', seconds: 0 });
    expect(drillView(r, t(4_250)).latency).toEqual({ state: 'elapsed', seconds: 4.25 });
    expect(drillView(r, t(-500)).latency).toEqual({ state: 'elapsed', seconds: 0 });
  });

  it('falls back to when the revocation step finished if the block time is missing', () => {
    const r = record({ ownerRevokes: { status: 'done', at: REVOKED } });
    expect(drillView(r, t(1_000)).latency).toEqual({ state: 'elapsed', seconds: 1 });
  });

  it('replaces the elapsed clock with the measured value from block times, even if lower', () => {
    const r = record(
      {
        ownerRevokes: { status: 'done', tx: tx('aa'.repeat(32), 'success', REVOKED) },
        freeze: { status: 'done', tx: tx('bb'.repeat(32), 'success', '2026-12-05T03:00:06.400Z') },
      },
      {
        freezeTime: {
          ms: 6_400,
          seconds: '6.400',
          revocation: { hash: 'aa'.repeat(32), blockTime: REVOKED, explorerUrl: '' },
          freeze: { hash: 'bb'.repeat(32), blockTime: '2026-12-05T03:00:06.400Z', explorerUrl: '' },
          method: 'block times',
        },
        freezeLatencyMs: 6_400,
      },
    );
    for (const now of [t(0), t(7_900), t(99_000)]) {
      expect(drillView(r, now).latency).toEqual({
        state: 'measured',
        seconds: 6.4,
        revocationTx: 'aa'.repeat(32),
        freezeTx: 'bb'.repeat(32),
      });
    }
  });

  it('stops the clock when the freeze is done but not yet measured, or the drill failed', () => {
    const done = record({
      ownerRevokes: { status: 'done', at: REVOKED },
      freeze: { status: 'done' },
    });
    expect(drillView(done, t(5_000)).latency).toEqual({ state: 'pending' });
    const failed = record({ ownerRevokes: { status: 'done', at: REVOKED } }, { status: 'failed' });
    expect(drillView(failed, t(5_000)).latency).toEqual({ state: 'pending' });
  });

  it('maps each step to its state', () => {
    const v = drillView(
      record({
        leak: { status: 'done' },
        attackerPays: { status: 'done', tx: tx('01'.repeat(32), 'success') },
        ownerRevokes: { status: 'running' },
        freeze: { status: 'failed' },
        attackerRetries: { status: 'done', tx: tx('02'.repeat(32), 'rejected') },
      }),
      t(0),
    );
    expect(Object.fromEntries(v.steps.map((s) => [s.id, s.state]))).toEqual({
      leak: 'done',
      attackerPays: 'finalized',
      ownerRevokes: 'running',
      freeze: 'failed',
      attackerRetries: 'rejected_by_chain',
      unlisted: 'not_run',
    });
  });
});
