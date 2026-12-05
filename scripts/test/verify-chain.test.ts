import { describe, expect, it } from 'vitest';
import { FakeRail } from '@kya-desk/kya-core';
import type { EvidenceEntry } from '@kya-desk/kya-core';
import { compareWithChain, expectedListings, sinceSwitch } from '../src/lib/verify-chain.js';

const GOV = 'gov';
let seq = 0;
const entry = (kind: EvidenceEntry['kind'], payload: unknown, agentId?: string): EvidenceEntry => ({
  seq: seq++,
  at: '2026-12-05T03:00:00.000Z',
  kind,
  ...(agentId ? { agentId } : {}),
  payload,
  prevHash: '',
  hash: '',
});
const approved = (agentId: string, agentWallet: string) =>
  entry('decision', { record: { agentId, agentWallet, tier: 1, outcome: 'approved' } }, agentId);

describe('pnpm verify: the log against the token lists', () => {
  it('builds listings only after the last switch, with freezes and offboards', () => {
    seq = 0;
    const log = [
      approved('a', 'wa'),
      entry('rail.switch', { from: 'fake', to: 'plt', endedListings: [], note: '' }),
      approved('b', 'wb'),
      approved('c', 'wc'),
      entry(
        'freeze',
        { agentWallet: 'wb', trigger: { kind: 'registry.revoked' }, tx: { outcome: 'success' } },
        'b',
      ),
      entry(
        'offboard',
        { agentWallet: 'wc', trigger: { kind: 'mandate.expired' }, tx: { outcome: 'success' } },
        'c',
      ),
    ];
    const since = sinceSwitch(log);
    expect(since.rail).toBe('plt');
    const expected = expectedListings(since.entries);
    expect([...expected.values()].map((l) => [l.wallet, l.status])).toEqual([
      ['wb', 'frozen'],
      ['wc', 'offboarded'],
    ]);
  });

  it('reports a wallet allow-listed with no decision, a missing freeze and an unlisted issuer', async () => {
    seq = 0;
    const chain = new FakeRail({ governanceAccount: GOV });
    const since = [approved('a', 'wa'), approved('b', 'wb')];
    const expected = expectedListings([
      ...since,
      entry('freeze', { agentWallet: 'wb', trigger: { kind: 'registry.revoked' } }, 'b'),
    ]);
    await chain.allow('wa');
    await chain.allow('wb'); // frozen in the log, but never denied on chain
    await chain.allow('stray'); // allow-listed with no decision: the decision-after-chain gap
    const r = await compareWithChain(expected, ['stray', 'other', GOV], chain, GOV);
    expect(r.findings.map((f) => [f.account, f.message.split(' (')[0]])).toEqual([
      ['stray', 'allow-listed with no listing in the log'],
      ['gov', 'the issuer account is not on its own allow list'],
      ['wb', 'frozen in the log'],
    ]);
  });

  it('finds nothing when the chain matches the log', async () => {
    seq = 0;
    const chain = new FakeRail({ governanceAccount: GOV });
    await chain.allow(GOV);
    await chain.allow('wa');
    const r = await compareWithChain(expectedListings([approved('a', 'wa')]), ['x'], chain, GOV);
    expect(r.findings).toEqual([]);
  });
});
