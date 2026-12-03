/** The drill panel's rules: step states, and a latency counter that never counts up a stored result. */
import { describe, expect, it } from 'vitest';
import { DRILL_STEPS, asDrill, drillView } from '../src/drill.js';

const REVOKED = '2026-12-05T03:00:00.000Z';
const t = (ms: number) => Date.parse(REVOKED) + ms;

describe('drillView', () => {
  it('shows all six steps as not run, and no latency, before any drill', () => {
    const v = drillView(undefined, t(0));
    expect(v.latency).toEqual({ state: 'pending' });
    expect(v.steps.map((s) => s.id)).toEqual(DRILL_STEPS.map((s) => s.id));
    expect(v.steps.every((s) => s.state === 'not_run')).toBe(true);
  });

  it('runs in real time from the revocation while the freeze is not finalized', () => {
    const record = { steps: [{ id: 'ownerRevokes', at: REVOKED }] };
    expect(drillView(record, t(0)).latency).toEqual({ state: 'running', seconds: 0 });
    expect(drillView(record, t(4_250)).latency).toEqual({ state: 'running', seconds: 4.25 });
    expect(drillView(record, t(-500)).latency).toEqual({ state: 'running', seconds: 0 });
  });

  it('shows the measured value at once, whatever the time now', () => {
    const record = {
      freezeLatencyMs: 6_400,
      steps: [
        { id: 'ownerRevokes', at: REVOKED },
        { id: 'freeze', tx: { hash: 'ab'.repeat(32), outcome: 'success' as const } },
      ],
    };
    expect(drillView(record, t(0)).latency).toEqual({ state: 'measured', seconds: 6.4 });
    expect(drillView(record, t(99_000)).latency).toEqual({ state: 'measured', seconds: 6.4 });
  });

  it('stops running once the freeze is finalized, even before the latency is written', () => {
    const record = {
      steps: [
        { id: 'ownerRevokes', at: REVOKED },
        { id: 'freeze', tx: { outcome: 'success' as const } },
      ],
    };
    expect(drillView(record, t(10_000)).latency).toEqual({ state: 'pending' });
  });

  it('maps each step outcome to its state, and ignores unknown steps', () => {
    const v = drillView(
      {
        steps: [
          { id: 'leak', note: 'key copied' },
          { id: 'attackerPays', tx: { hash: '01'.repeat(32), outcome: 'success' } },
          {
            id: 'attackerRetries',
            tx: { hash: '02'.repeat(32), outcome: 'rejected', rejectReason: 'sender in deny list' },
          },
          { id: 'somethingNew' },
        ],
      },
      t(0),
    );
    const state = Object.fromEntries(v.steps.map((s) => [s.id, s.state]));
    expect(state).toEqual({
      leak: 'recorded',
      attackerPays: 'finalized',
      ownerRevokes: 'not_run',
      freeze: 'not_run',
      attackerRetries: 'rejected_by_chain',
      unlisted: 'not_run',
    });
    expect(v.steps.find((s) => s.id === 'attackerRetries')?.tx?.hash).toBe('02'.repeat(32));
  });

  it('reads only objects as drill records', () => {
    expect(asDrill(null)).toBeUndefined();
    expect(asDrill('drill')).toBeUndefined();
    expect(asDrill({ steps: [] })).toEqual({ steps: [] });
  });
});
