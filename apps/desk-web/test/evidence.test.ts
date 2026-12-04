/** Evidence in words: entry summaries, loads explained by annotations, overview counts. */
import { describe, expect, it } from 'vitest';
import type { AgentRow, EvidenceEntry } from '../src/api.js';
import {
  entrySummary,
  firstSentence,
  loadRows,
  overviewCounts,
  railSwitchOf,
  withRailSwitches,
} from '../src/evidence.js';
import { ccd2, yenShort } from '../src/format.js';

const A = '8f06000000000000';
let n = 0;
const e = (
  kind: string,
  payload: Record<string, unknown>,
  at = '2026-12-03T02:12:42.959Z',
): EvidenceEntry => ({
  seq: n++,
  at,
  kind,
  agentId: A,
  payload,
  prevHash: '0'.repeat(64),
  hash: String(n).padStart(64, '0'),
});
const checks = (passed: number, failedId?: string) => [
  ...Array.from({ length: passed }, (_, i) => ({ id: `c${i}`, passed: true, detail: '' })),
  ...(failedId ? [{ id: failedId, passed: false, detail: '' }] : []),
];
const fake = (hash: string) => ({
  hash,
  outcome: 'success',
  explorerUrl: `fake://kyajpy/tx/${hash}`,
});

describe('entrySummary', () => {
  it('says what each kind of entry did', () => {
    expect(
      entrySummary(e('decision', { record: { tier: 2, outcome: 'approved', checks: checks(15) } })),
    ).toBe('approved Tier 2, 15/15');
    expect(
      entrySummary(
        e('decision', { record: { tier: 1, outcome: 'already_listed', checks: checks(8) } }),
      ),
    ).toBe('already listed Tier 1, 8/8');
    expect(
      entrySummary(
        e('decision', {
          record: { tier: 1, outcome: 'rejected', checks: checks(4, 'wallet.challenge') },
        }),
      ),
    ).toBe('refused Tier 1, 4/5 · failed wallet.challenge');
    expect(entrySummary(e('load', { amount: '10000.00', tx: fake('aa') }))).toBe(
      'load ¥10,000 · fake rail',
    );
    expect(
      entrySummary(
        e('load', {
          amount: '250.50',
          tx: { hash: 'bb', explorerUrl: 'https://ccdexplorer.io/x' },
        }),
      ),
    ).toBe('load ¥250.50');
    expect(
      entrySummary(e('annotation', { text: 'Entries 1 and 6 each load ¥10,000. Cause: a bug.' })),
    ).toBe('Entries 1 and 6 each load ¥10,000');
    expect(entrySummary(e('freeze', { reason: 'Agent revoked in the registry. More.' }))).toBe(
      'freeze: Agent revoked in the registry',
    );
    expect(entrySummary(e('offboard', {}))).toBe('offboard');
  });

  it('takes the first sentence without splitting decimals', () => {
    expect(firstSentence('Loads of 10000.00 twice. Then more.')).toBe('Loads of 10000.00 twice');
    expect(firstSentence('No full stop')).toBe('No full stop');
  });
});

describe('loadRows', () => {
  it('marks the load that takes the day above the daily load, links its annotation, newest first', () => {
    n = 0;
    const entries = [
      e('decision', { record: { outcome: 'approved' } }, '2026-12-03T02:12:42.959Z'),
      e('load', { amount: '10000.00', tx: fake('01') }, '2026-12-03T02:12:42.960Z'),
      e('load', { amount: '10000.00', tx: fake('02') }, '2026-12-03T02:40:15.545Z'),
      e('load', { amount: '10000.00', tx: fake('03') }, '2026-12-04T01:00:00.000Z'),
      e('annotation', { about: [0, 1, 2], text: 'Two loads on one day.' }),
    ];
    const rows = loadRows(entries, '10000.00');
    expect(rows.map((r) => [r.seq, r.aboveDailyLoad, r.notes.map((x) => x.seq)])).toEqual([
      [3, false, []],
      [2, true, [4]],
      [1, false, [4]],
    ]);
  });

  it('marks nothing for a receive-only account with no daily load', () => {
    n = 0;
    expect(
      loadRows([e('load', { amount: '5.00' }), e('load', { amount: '5.00' })], undefined).some(
        (r) => r.aboveDailyLoad,
      ),
    ).toBe(false);
  });
});

describe('overviewCounts', () => {
  const row = (status: string, denyListed?: boolean) =>
    ({ status, watch: denyListed === undefined ? null : { denyListed } }) as unknown as AgentRow;

  it('counts listed, refused and frozen, and finds the last anchor', () => {
    n = 0;
    const entries = [
      e('decision', { record: { outcome: 'approved' } }),
      e('decision', { record: { outcome: 'rejected' } }),
      e(
        'anchor',
        { tx: { hash: 'cc', explorerUrl: 'https://ccdexplorer.io/testnet/transaction/cc' } },
        '2026-12-03T03:00:00.000Z',
      ),
      e('decision', { record: { outcome: 'rejected' } }),
      e(
        'anchor',
        { tx: { hash: 'dd', explorerUrl: 'https://ccdexplorer.io/testnet/transaction/dd' } },
        '2026-12-03T04:00:00.000Z',
      ),
    ];
    const c = overviewCounts([row('active', false), row('active', true), row('frozen')], entries);
    expect(c).toMatchObject({
      listed: 2,
      refused: 2,
      frozen: 2,
      lastAnchor: { seq: 4, tx: { hash: 'dd' } },
    });
    expect(overviewCounts([], []).lastAnchor).toBeUndefined();
  });
});

describe('number formats', () => {
  it('shows whole yen without decimals, and CCD to two places, rounded half up', () => {
    expect(yenShort('10000.00')).toBe('¥10,000');
    expect(yenShort('10000.50')).toBe('¥10,000.50');
    expect(ccd2('19871.066675')).toBe('19,871.07');
    expect(ccd2('2000.000000')).toBe('2,000.00');
    expect(ccd2('0.994999')).toBe('0.99');
    expect(ccd2('0.995')).toBe('1.00');
  });
});

describe('rail.switch', () => {
  const sw = (seq: number): EvidenceEntry => ({
    seq,
    at: '2026-12-04T01:00:00.000Z',
    kind: 'rail.switch',
    payload: {
      from: 'fake',
      to: 'plt',
      endedListings: [
        { agentId: A, agentWallet: 'w', tier: 2 },
        { agentId: '9006000000000000', agentWallet: 'x', tier: 3 },
      ],
      note: 'KYAJPY issued',
    },
    prevHash: 'p',
    hash: `s${seq}`,
  });

  it("reads the new rail's token from the entry when it names one", () => {
    const named = { ...sw(21), payload: { ...sw(21).payload, token: { tokenId: 'KYAJPY' } } };
    expect(railSwitchOf(named)?.token).toEqual({ tokenId: 'KYAJPY' });
    expect(railSwitchOf(sw(20))?.token).toBeUndefined();
  });

  it('says which rail the Desk moved to and how many listings ended', () => {
    expect(entrySummary(sw(20))).toBe('rail switch fake → plt · 2 listings ended');
    expect(railSwitchOf(sw(20))?.to).toBe('plt');
    expect(railSwitchOf(e('load', { amount: '1.00' }))).toBeUndefined();
  });

  it("merges the log's switches into an agent's entries, in log order", () => {
    const mine = [
      { ...e('decision', {}), seq: 5 },
      { ...e('load', {}), seq: 25 },
    ];
    const all = [...mine, { ...e('decision', {}), seq: 7, agentId: 'other' }, sw(20)];
    expect(withRailSwitches(mine, all).map((x) => x.seq)).toEqual([5, 20, 25]);
  });
});
