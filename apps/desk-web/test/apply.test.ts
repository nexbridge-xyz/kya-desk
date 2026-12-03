/** The apply page's logic: limits, input, the Desk's daily count, decisions and transactions. */
import { TESTNET_DEFAULTS, toDecimalString } from '@kya-desk/kya-core';
import { describe, expect, it } from 'vitest';
import type { DecisionRecord, EvidenceEntry } from '../src/api.js';
import {
  SELF_SERVE,
  agentInputOk,
  curlExample,
  decisionFor,
  listedRefusal,
  loadFor,
  mcpExample,
  sameAgent,
  txRows,
} from '../src/apply.js';

const A = '8f06000000000000';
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
  it('reads the limits from kya-core TESTNET_DEFAULTS', () => {
    const c = TESTNET_DEFAULTS;
    expect(SELF_SERVE).toEqual({
      firstLoad: toDecimalString(c.selfServe.firstLoad, 2),
      maxNewAgentsPerDay: c.selfServe.maxNewAgentsPerDay,
      balanceCap: toDecimalString(c.tiers.tier1.balanceCap, 2),
      validityDays: 7,
    });
    expect(SELF_SERVE.firstLoad).toBe('500.00');
    expect(SELF_SERVE.balanceCap).toBe('1000.00');
  });

  it('accepts the agent forms the Desk accepts', () => {
    for (const ok of ['1679', '#1679', ' 1679 ', A]) expect(agentInputOk(ok)).toBe(true);
    for (const bad of ['', 'abc', '8F06000000000000', '12345678901234567890', '-1'])
      expect(agentInputOk(bad)).toBe(false);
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

  it("reads already listed from the Desk's answer, at apply or in a decision", () => {
    const listedAs = { agentId: A, tier: 1, decision: { seq: 11, hash: 'h11' } };
    const r = {
      ...record('approved', []),
      outcome: 'already_listed' as const,
      alreadyListed: listedAs,
    };
    const entries = [e('decision', { applicationId: 'app-9', record: r })];
    expect(decisionFor(entries, 'app-9')?.record).toMatchObject({
      outcome: 'already_listed',
      alreadyListed: listedAs,
    });
    expect(loadFor(entries, 'app-9')).toBeUndefined();
    const listing = {
      agentId: A,
      agentWallet: 'w',
      tier: 1,
      expiresAt: '2026-12-10T13:46:49.091Z',
      decision: { seq: 11, hash: 'h11' },
    };
    expect(
      listedRefusal({ ok: false, status: 409, error: 'x', outcome: 'already_listed', listing }),
    ).toBe(true);
    expect(
      listedRefusal({ ok: false, status: 404, error: 'agent not found in the registry' }),
    ).toBe(false);
  });

  it('names the SDK call that makes walletSignature, and shows the MCP call', () => {
    expect(curlExample('1679')).toContain('signMessage(account, message, signer)');
    const m = mcpExample();
    expect(m).toContain('"name":"kya_apply"');
    expect(m).toContain('http://127.0.0.1:8413/mcp');
  });

  it('tells whether what was typed names the listed agent', () => {
    expect(sameAgent('1679', A)).toBe(true);
    expect(sameAgent('#1679', A)).toBe(true);
    expect(sameAgent(A, A)).toBe(true);
    expect(sameAgent('1697', A)).toBe(false);
  });
});
