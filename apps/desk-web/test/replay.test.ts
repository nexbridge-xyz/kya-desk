/** #/apply/<applicationId>: one logged decision shown again, from GET /kya/evidence only. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { replayDecision } from '../src/pages/Apply.js';

const A = 'a106000000000000';
const record = {
  agentId: A,
  agentWallet: 'w',
  ownerAccount: 'o',
  tier: 1,
  outcome: 'rejected',
  checks: [{ id: 'badge.valid', passed: false, detail: 'invalid' }],
  txs: [],
  decidedAt: '2026-12-05T03:00:00.000Z',
};
const log = {
  chain: { ok: true, count: 2 },
  entries: [
    {
      seq: 30,
      at: 'x',
      kind: 'decision',
      agentId: A,
      payload: { applicationId: 'app-aa', record },
      prevHash: 'p',
      hash: 'h30',
    },
    {
      seq: 31,
      at: 'x',
      kind: 'decision',
      agentId: A,
      payload: { applicationId: 'app-bb', record },
      prevHash: 'h30',
      hash: 'h31',
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('replayDecision', () => {
  it('rebuilds the decided state of that one application with GETs only', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('fetch', (url: string, init?: { method?: string }) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      return Promise.resolve(new Response(JSON.stringify(log)));
    });
    const r = await replayDecision('app-bb');
    expect(r?.agent).toBe('1697');
    expect(r?.decided.seq).toBe(31);
    expect(r?.app).toMatchObject({ applicationId: 'app-bb', agentId: A, tier: 1 });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(await replayDecision('app-cc')).toBeUndefined();
  });
});
