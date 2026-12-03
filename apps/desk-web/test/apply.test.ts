/** The apply page's logic: limits, input, the Desk's daily count, decisions and transactions. */
import { TESTNET_DEFAULTS, toDecimalString } from '@kya-desk/kya-core';
import { describe, expect, it } from 'vitest';
import type { DecisionRecord, EvidenceEntry } from '../src/api.js';
import {
  SELF_SERVE,
  agentInputOk,
  approvedOn,
  curlExample,
  decisionFor,
  loadFor,
  txRows,
} from '../src/apply.js';

const A = '8f06000000000000';
const B = '9006000000000000';
let n = 0;
const e = (
  kind: string,
  payload: Record<string, unknown>,
  agentId = A,
  at = '2026-12-03T02:12:42.959Z',
): EvidenceEntry => ({ seq: ++n, at, kind, agentId, payload, prevHash: '0', hash: `h${n}` });

const record = (outcome: 'approved' | 'rejected', txs: DecisionRecord['txs']): DecisionRecord => ({
  agentId: A,
  agentWallet: 'w',
  ownerAccount: 'o',
  tier: 1,
  outcome,
  checks: [{ id: 'registry.found', passed: true, detail: 'ok' }],
  txs,
  decidedAt: '2026-12-03T02:12:40.000Z',
});
const tx = (hash: string) => ({
  hash,
  outcome: 'success' as const,
  explorerUrl: `https://x/${hash}`,
});

describe('apply page', () => {
  it('states the limits the Desk enforces', () => {
    const s = TESTNET_DEFAULTS.selfServe;
    expect(SELF_SERVE.maxNewAgentsPerDay).toBe(s.maxNewAgentsPerDay);
    expect(`${SELF_SERVE.firstLoad}.00`).toBe(toDecimalString(s.firstLoad, 2));
  });

  it('accepts the agent forms the Desk accepts', () => {
    for (const ok of ['1679', '#1679', ' 1679 ', A]) expect(agentInputOk(ok)).toBe(true);
    for (const bad of ['', 'abc', '8F06000000000000', '12345678901234567890', '-1'])
      expect(agentInputOk(bad)).toBe(false);
  });

  it('counts approvals per UTC day as the Desk does: distinct agents, approved only', () => {
    const entries = [
      e('decision', { record: { outcome: 'approved' } }, A),
      e('decision', { record: { outcome: 'approved' } }, A),
      e('decision', { record: { outcome: 'rejected' } }, B),
      e('decision', { record: { outcome: 'approved' } }, B, '2026-12-02T23:59:59.000Z'),
      e('load', { record: { outcome: 'approved' } }, B),
    ];
    expect(approvedOn(entries, '2026-12-03')).toBe(1);
    expect(approvedOn(entries, '2026-12-02')).toBe(1);
  });

  it('finds the decision and first load for one application', () => {
    const r = record('approved', [tx('allow'), tx('load')]);
    const entries = [
      e('decision', { applicationId: 'app-other', record: record('rejected', []) }),
      e('decision', { applicationId: 'app-1', record: r }),
      e('load', { applicationId: 'app-1', amount: '500.00', tx: tx('load') }),
    ];
    expect(decisionFor(entries, 'app-1')).toEqual({ seq: entries[1]!.seq, record: r });
    expect(decisionFor(entries, 'app-2')).toBeUndefined();
    expect(loadFor(entries, 'app-1')).toEqual({ amount: '500.00', hash: 'load' });
  });

  it('names the allow-list and load transactions of a Tier 1 approval', () => {
    const r = record('approved', [tx('allow'), tx('load')]);
    expect(txRows(r, { amount: '500.00', hash: 'load' }).map((x) => [x.what, x.amount])).toEqual([
      ['allow list', undefined],
      ['first load', '500.00'],
    ]);
  });

  it('shows the flow as curl with the real ids once known, and never a key', () => {
    const c = curlExample('1679', 'app-1234');
    expect(c).toContain('"agentId":"1679","tier":1');
    expect(c).toContain('"applicationId":"app-1234"');
    expect(c).toContain('http://127.0.0.1:8410/kya/complete');
    expect(c).not.toMatch(/key|seed|private/i);
  });
});
