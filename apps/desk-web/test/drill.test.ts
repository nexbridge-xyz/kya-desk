/** The drill panel's rules on kya-core's record: step states, and the two clocks. */
import { DRILL_STEPS as CORE_STEPS } from '@kya-desk/kya-core';
import type { DrillRecord, DrillStep } from '@kya-desk/kya-core';
import { describe, expect, it } from 'vitest';
import { DRILL_STEPS, byHandSteps, drillFileName, drillView, stepLine } from '../src/drill.js';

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
      attackerRetries: 'rejected_on_chain',
      unlisted: 'not_run',
    });
  });
});

describe('on cis2 nothing says "by the chain", at any moment of a drill', () => {
  const D6 =
    'contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"sender in deny list"})';
  const D9 =
    'contract <13260,0> rejected kyajpy_cis2.transfer with code -9 (operationNotPermitted {"reason":"recipient not in allow list"})';
  const rej = (h: string, rejectReason: string) => ({
    ...tx(h.repeat(32), 'rejected'),
    rejectReason,
  });
  const moments: DrillRecord[] = [
    record({}, { rail: 'cis2' }),
    record({ leak: { status: 'done' }, attackerPays: { status: 'running' } }, { rail: 'cis2' }),
    record(
      {
        leak: { status: 'done' },
        attackerPays: { status: 'done', tx: tx('01'.repeat(32), 'success') },
        ownerRevokes: { status: 'done', tx: tx('02'.repeat(32), 'success') },
        freeze: { status: 'running' },
      },
      { rail: 'cis2' },
    ),
    record(
      {
        leak: { status: 'done' },
        attackerPays: { status: 'done', tx: tx('01'.repeat(32), 'success') },
        ownerRevokes: { status: 'done', tx: tx('02'.repeat(32), 'success') },
        freeze: { status: 'done', tx: tx('03'.repeat(32), 'success') },
        attackerRetries: { status: 'done', tx: rej('04', D6) },
        unlisted: { status: 'done', tx: rej('05', D9) },
      },
      { rail: 'cis2', status: 'complete' },
    ),
  ];
  it("in every line and badge, from main's DRILL_STEPS texts on", () => {
    for (const r of [null, ...moments]) {
      for (const step of drillView(r, t(0)).steps) {
        const shown = `${stepLine(step)} ${step.state}`;
        expect(shown).not.toMatch(/by the chain|by_chain/i);
      }
    }
  });
  it('names the token contract and its reason once the transfers are rejected', () => {
    const steps = drillView(moments[3], t(0)).steps;
    const byId = Object.fromEntries(steps.map((s) => [s.id, [s.state, stepLine(s)]]));
    expect(byId.attackerRetries).toEqual([
      'rejected_by_contract',
      'Rejected by the token contract: sender in deny list.',
    ]);
    expect(byId.unlisted).toEqual([
      'rejected_by_contract',
      'Rejected by the token contract: recipient not in allow list.',
    ]);
  });
});

describe("a step's line says only what the record shows", () => {
  const D6 =
    'contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"sender in deny list"})';
  const NO_FEE = 'The sender/sponsor did not have enough funds to cover the costs';
  // The 2026-12-07 drill as recorded: the repeat transfer failed before reaching the chain, so the
  // unlisted payment never ran.
  const dec7 = record(
    {
      leak: {
        status: 'done',
        note: "The attacker script read agent-e's key file and signs with it directly through the SDK.",
      },
      attackerPays: { status: 'done', passed: true, tx: tx('01'.repeat(32), 'success') },
      ownerRevokes: { status: 'done', passed: true, tx: tx('02'.repeat(32), 'success', REVOKED) },
      freeze: { status: 'done', passed: true, tx: tx('03'.repeat(32), 'success') },
      attackerRetries: { status: 'failed', passed: false, note: NO_FEE },
    },
    { rail: 'cis2', status: 'failed' },
  );
  const lines = (r: DrillRecord | null) =>
    Object.fromEntries(drillView(r, t(0)).steps.map((s) => [s.id, stepLine(s)]));

  it('marks every step not run yet or still running as expected', () => {
    for (const line of Object.values(lines(null))) expect(line).toMatch(/^Expected: /);
    const running = lines(
      record({ leak: { status: 'done' }, attackerPays: { status: 'running' } }, { rail: 'cis2' }),
    );
    expect(running.attackerPays).toBe('Expected: Goes through: the key is live.');
    expect(running.attackerRetries).toBe('Expected: Rejected on chain by the token contract.');
    expect(running.leak).toBe('The attacker uses it straight from the SDK, not through our apps.');
  });

  it('shows a failed step with the note the record gives, and a step after it as expected', () => {
    const l = lines(dec7);
    expect(l.attackerRetries).toBe(`${NO_FEE}.`);
    expect(l.unlisted).toBe(
      'Expected: Rejected on chain by the token contract, even before any freeze.',
    );
    expect(l.freeze).toBe("Wallet added to the contract token's deny list.");
  });

  it('never says a step was rejected unless the record has a rejected transaction', () => {
    const passedNoTx = record(
      {
        attackerRetries: { status: 'done', passed: true },
        unlisted: { status: 'done', passed: true, note: 'checked by hand' },
      },
      { rail: 'cis2' },
    );
    const wentThrough = record(
      { attackerRetries: { status: 'failed', passed: false, tx: tx('04'.repeat(32), 'success') } },
      { rail: 'cis2', status: 'failed' },
    );
    const silent = record(
      { attackerRetries: { status: 'failed', passed: false } },
      { rail: 'cis2', status: 'failed' },
    );
    expect(lines(passedNoTx).attackerRetries).toBe('No transaction in the drill record.');
    expect(lines(passedNoTx).unlisted).toBe('checked by hand.');
    expect(lines(wentThrough).attackerRetries).toBe('Went through on chain.');
    expect(lines(silent).attackerRetries).toBe('Failed. The drill record gives no reason.');
    const rejected = record(
      {
        attackerRetries: {
          status: 'done',
          passed: true,
          tx: { ...tx('05'.repeat(32), 'rejected'), rejectReason: D6 },
        },
      },
      { rail: 'cis2' },
    );
    for (const r of [null, dec7, passedNoTx, wentThrough, silent, rejected]) {
      for (const step of drillView(r, t(0)).steps) {
        if (/^Rejected/.test(stepLine(step))) expect(step.tx?.outcome).toBe('rejected');
      }
    }
    expect(lines(rejected).attackerRetries).toBe(
      'Rejected by the token contract: sender in deny list.',
    );
  });
});

describe('transfers sent by hand after the drill (GET /kya/drill afterDrill)', () => {
  const B3 = 'b3c55a1264ecd573498311bf04edaa09c2bf6eb37b60d2432cbeb6542353e443';
  const B7 = '7b71bd47a1143390251e513bf2c68e6c74b66e1c798fb1b5fbc457303a8e2b5d';
  const reason = (code: string, why: string) =>
    `contract <13260,0> rejected kyajpy_cis2.transfer with code ${code} (operationNotPermitted {"reason":"${why}"})`;
  const sent = (hash: string, rejectReason: string, finalizedAt: string) => ({
    hash,
    outcome: 'rejected' as const,
    rejectReason,
    finalizedAt,
    explorerUrl: `https://ccdexplorer.io/testnet/transaction/${hash}`,
  });
  // The 2026-12-07 drill record and its after-drill file, as the Desk serves them.
  const drill = record(
    {
      leak: { status: 'done' },
      attackerPays: { status: 'done', passed: true, tx: tx('01'.repeat(32), 'success') },
      ownerRevokes: { status: 'done', passed: true, tx: tx('02'.repeat(32), 'success') },
      freeze: { status: 'done', passed: true, tx: tx('03'.repeat(32), 'success') },
      attackerRetries: {
        status: 'failed',
        passed: false,
        note: 'The sender/sponsor did not have enough funds to cover the costs',
      },
    },
    { rail: 'cis2', status: 'failed', startedAt: '2026-12-07T05:41:26.544Z' },
  );
  const after = {
    kind: 'after-drill-transfers',
    network: 'testnet',
    token: 'CIS-2 <13260,0>',
    drill: 'evidence/drill-2026-12-07T05-41-26-544Z.json',
    why: 'The drill could not pay the fee for its repeat transfer.',
    startedAt: '2026-12-07T06:16:32.226Z',
    topUp: { hash: 'f3'.repeat(32), outcome: 'success', explorerUrl: 'x' },
    steps: [
      {
        id: 'attackerRetries',
        what: 'agent-e pays the seller',
        expect: '-6',
        passed: true,
        tx: sent(B3, reason('-6', 'sender in deny list'), '2026-12-07T06:16:35.033Z'),
      },
      {
        id: 'unlisted',
        what: 'agent-a pays desk-ops',
        expect: '-9',
        passed: true,
        tx: sent(B7, reason('-9', 'recipient not in allow list'), '2026-12-07T06:16:43.033Z'),
      },
    ],
    status: 'complete',
    file: 'evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json',
  };

  it('names the record file as the drill runner does', () => {
    expect(drillFileName('2026-12-07T05:41:26.544Z')).toBe('drill-2026-12-07T05-41-26-544Z.json');
  });

  it('lists the two under steps 05 and 06, sent by hand at 15:16 JST, with what the contract did', () => {
    const byHand = byHandSteps(drill, [after]);
    expect(Object.keys(byHand).sort()).toEqual(['attackerRetries', 'unlisted']);
    expect(byHand.attackerRetries?.map((h) => [h.line, h.tx.hash])).toEqual([
      [
        'Sent by hand after the drill, at 15:16 JST. Rejected by the token contract: sender in deny list.',
        B3,
      ],
    ]);
    expect(byHand.unlisted?.map((h) => [h.line, h.tx.explorerUrl])).toEqual([
      [
        'Sent by hand after the drill, at 15:16 JST. Rejected by the token contract: recipient not in allow list.',
        `https://ccdexplorer.io/testnet/transaction/${B7}`,
      ],
    ]);
  });

  it("leaves the drill's own steps and status as recorded: failed, and step 06 not run", () => {
    const steps = drillView(drill, t(0)).steps;
    const byId = Object.fromEntries(steps.map((s) => [s.id, [s.state, stepLine(s)]]));
    expect(byId.attackerRetries?.[0]).toBe('failed');
    expect(byId.unlisted).toEqual([
      'not_run',
      'Expected: Rejected on chain by the token contract, even before any freeze.',
    ]);
    const shown = [
      ...steps.map((s) => `${s.state} ${stepLine(s)}`),
      ...Object.values(byHandSteps(drill, [after])).flatMap((l) => (l ?? []).map((h) => h.line)),
    ];
    for (const line of shown) expect(line).not.toMatch(/complete/i);
  });

  it('reads a missing or malformed list, or a file for another drill, as none', () => {
    for (const a of [
      undefined,
      null,
      {},
      'x',
      [null],
      [{ kind: 'x' }],
      [{ ...after, steps: 'x' }],
    ]) {
      expect(byHandSteps(drill, a)).toEqual({});
    }
    expect(
      byHandSteps(drill, [{ ...after, drill: 'evidence/drill-2026-12-05T05-07-59-000Z.json' }]),
    ).toEqual({});
    expect(byHandSteps(null, [after])).toEqual({});
    const odd = { ...after, steps: [null, { id: 'unlisted' }, { id: 7, tx: after.steps[0]!.tx }] };
    expect(byHandSteps(drill, [odd])).toEqual({});
  });

  it('gives the date when a transfer was final on another day in JST', () => {
    const late = {
      ...after,
      steps: [
        {
          ...after.steps[0]!,
          tx: { ...after.steps[0]!.tx, finalizedAt: '2026-12-08T01:00:00.000Z' },
        },
      ],
    };
    expect(byHandSteps(drill, [late]).attackerRetries?.[0]?.line).toBe(
      'Sent by hand after the drill, at 2026-12-08 10:00 JST. Rejected by the token contract: sender in deny list.',
    );
  });
});
