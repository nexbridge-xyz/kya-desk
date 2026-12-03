import { describe, expect, it } from 'vitest';
import { CARD_FETCH_RETRY, TESTNET_ACCOUNTS, agentTier1Checks } from '../src/index.js';
import type { AgentCheckSources, BadgeCheck, RegistryAgent } from '../src/index.js';

const ID = '8f06000000000000';
const agent = (over: Partial<RegistryAgent> = {}): RegistryAgent => ({
  agentId: ID,
  ownerAccount: TESTNET_ACCOUNTS['owner-a'],
  agentWallet: TESTNET_ACCOUNTS['agent-a'],
  registeredAt: '2026-12-01T00:00:00Z',
  status: 'active',
  ...over,
});
const badge = (valid: boolean, checks: Record<string, boolean> = {}): BadgeCheck => ({
  agentId: ID,
  badgeValid: valid,
  checkedAt: '2026-12-03T00:00:00Z',
  details: { checks },
  source: 'https://badge.invalid',
});

function sources(answers: Array<BadgeCheck | undefined>) {
  const calls: string[] = [];
  const s: AgentCheckSources = {
    checkBadge: (_id, o) => {
      calls.push(`badge:${o.timeoutMs ?? 'default'}`);
      const a = answers.shift();
      return a ? Promise.resolve(a) : Promise.reject(new Error('no answer'));
    },
    badgeUrl: () => 'https://badge.invalid/check',
    sleep: (ms) => {
      calls.push(`sleep:${ms}`);
      return Promise.resolve();
    },
  };
  return { s, calls };
}

describe('agentTier1Checks', () => {
  it("runs the Desk's order: registry, wallet, badge", async () => {
    const { s, calls } = sources([badge(true)]);
    const r = await agentTier1Checks(ID, agent(), s);
    expect(r.checks.map((c) => c.id)).toEqual([
      'registry.found',
      'registry.active',
      'wallet.registered',
      'badge.valid',
    ]);
    expect(r.checks.every((c) => c.passed)).toBe(true);
    expect(r.wallet).toBe(TESTNET_ACCOUNTS['agent-a']);
    expect(calls).toEqual(['badge:default']);
  });

  it('asks once more, 3 s later with a 45 s timeout, when the card was not fetched', async () => {
    const { s, calls } = sources([badge(false, { card_fetched: false }), badge(true)]);
    const r = await agentTier1Checks(ID, agent(), s);
    expect(calls).toEqual([
      'badge:default',
      `sleep:${CARD_FETCH_RETRY.pauseMs}`,
      `badge:${CARD_FETCH_RETRY.timeoutMs}`,
    ]);
    expect(r.cardFetchRetried).toBe(true);
    expect(r.failedAt).toBeUndefined();
  });

  it('does not retry a badge that fails for another reason', async () => {
    const { s, calls } = sources([badge(false, { status_active: false })]);
    expect((await agentTier1Checks(ID, agent(), s)).failedAt).toBe('badge.valid');
    expect(calls).toEqual(['badge:default']);
  });

  it('fails wallet.registered when the registry names no agent wallet', async () => {
    const census = sources([badge(true)]);
    const r = await agentTier1Checks(ID, agent({ agentWallet: undefined }), census.s, {
      stopAtFirstFailure: true,
      beforeBadge: () => Promise.reject(new Error('not reached')),
    });
    expect(r.wallet).toBeUndefined();
    expect(r.failedAt).toBe('wallet.registered');
    expect(census.calls).toEqual([]);
  });

  it('runs every check for the Desk, and stops at the first failure for the census', async () => {
    const revoked = agent({ status: 'revoked' });
    const all = await agentTier1Checks(ID, revoked, sources([badge(true)]).s);
    expect(all.checks.map((c) => c.id)).toContain('badge.valid');
    expect(all.failedAt).toBe('registry.active');
    const census = sources([badge(true)]);
    const first = await agentTier1Checks(ID, revoked, census.s, { stopAtFirstFailure: true });
    expect(first.checks.map((c) => c.id)).toEqual(['registry.found', 'registry.active']);
    expect(census.calls).toEqual([]);
  });
});
