import { describe, expect, it } from 'vitest';
import { TESTNET_ACCOUNTS } from '@kya-desk/kya-core';
import { Watcher } from '../src/watcher.js';

const OPS = TESTNET_ACCOUNTS['desk-ops'];

describe('watcher: sponsor budget', () => {
  it('warns when desk-ops falls below 2,000 CCD, and only then', async () => {
    const warnings: string[] = [];
    let balance = 2_000_000_000n;
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.resolve(balance),
      minimumMicroCcd: 2_000_000_000n,
      warn: (m) => warnings.push(m),
    });
    expect(await w.tick()).toMatchObject({ balance: '2000.000000', low: false });
    expect(warnings).toEqual([]);
    balance = 1_999_999_999n;
    expect(await w.tick()).toMatchObject({ balance: '1999.999999', low: true });
    expect(warnings[0]).toContain('below 2000.000000 CCD');
  });

  it("keeps each agent's view: lists, registry, badge, cap and card", async () => {
    const warnings: string[] = [];
    let cardReads = 0;
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.resolve(10_000_000_000n),
      minimumMicroCcd: 1n,
      warn: (m) => warnings.push(m),
      now: () => new Date('2026-12-04T00:00:00Z'),
      agents: {
        listed: () => [
          { agentId: 'a', wallet: 'W1', cap: 1000n, label: 'agent #1', checkCap: true },
          { agentId: 'b', wallet: 'W2', cap: 0n, label: 'agent #2', checkCap: false },
        ],
        balanceOf: (wallet) => Promise.resolve(wallet === 'W1' ? 1500n : 700n),
        format: (v) => `¥${v}`,
        isAllowed: () => Promise.resolve(true),
        isDenied: (wallet) => Promise.resolve(wallet === 'W2'),
        registry: (agentId) =>
          agentId === 'a'
            ? Promise.resolve({
                agentId,
                ownerAccount: 'O',
                agentWallet: 'W1',
                agentUri: 'https://example.test/card.json',
                metadataHash: 'h',
                registeredAt: '2026-12-01T00:00:00Z',
                status: 'active' as const,
              })
            : Promise.reject(new Error('node unreachable')),
        badgeValid: (agentId) => Promise.resolve(agentId === 'a'),
        card: (uri) => {
          cardReads += 1;
          return Promise.resolve({ uri, name: 'FX quote buyer', hashMatches: true, detail: 'ok' });
        },
      },
    });
    await w.tick();
    await w.tick();
    expect(w.agentView('a')).toEqual({
      agentId: 'a',
      checkedAt: '2026-12-04T00:00:00.000Z',
      statusCheckedAt: '2026-12-04T00:00:00.000Z',
      detailsCheckedAt: '2026-12-04T00:00:00.000Z',
      allowListed: true,
      denyListed: false,
      registryStatus: 'active',
      badgeValid: true,
      balance: '¥1500',
      cap: '¥1000',
      aboveCap: true,
      card: {
        uri: 'https://example.test/card.json',
        name: 'FX quote buyer',
        hashMatches: true,
        detail: 'ok',
      },
    });
    // A receive-only seller is not checked against its cap; a failed read is reported, not guessed.
    expect(w.agentView('b')).toMatchObject({
      denyListed: true,
      badgeValid: false,
      balance: '¥700',
    });
    expect(w.agentView('b')).not.toHaveProperty('aboveCap');
    expect(w.agentView('b')).not.toHaveProperty('registryStatus');
    expect(w.agentView('b')?.errors).toEqual(['registry: node unreachable']);
    expect(w.aboveCap()).toEqual([{ agentId: 'a', wallet: 'W1', balance: '¥1500', cap: '¥1000' }]);
    expect(warnings.filter((m) => m.startsWith('ALERT agent #1 (W1) holds ¥1500'))).toHaveLength(2);
    expect(cardReads).toBe(1); // the card is read again only when its URI or hash changes
  });

  it('reports a failed read and keeps going', async () => {
    const warnings: string[] = [];
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.reject(new Error('node unreachable')),
      minimumMicroCcd: 1n,
      warn: (m) => warnings.push(m),
    });
    expect(await w.tick()).toBeUndefined();
    expect(warnings[0]).toContain('node unreachable');
  });

  it('reads registry status and the lists every round, badge and balance only in the slow one', async () => {
    const calls: string[] = [];
    let status: 'active' | 'revoked' = 'active';
    let denied = false;
    const inactive: string[] = [];
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.resolve(10_000_000_000n),
      minimumMicroCcd: 1n,
      warn: () => undefined,
      agents: {
        listed: () => [
          { agentId: 'a', wallet: 'W1', cap: 1000n, label: 'agent #1', checkCap: true },
        ],
        balanceOf: () => (calls.push('balance'), Promise.resolve(10n)),
        format: (v) => `¥${v}`,
        isAllowed: () => (calls.push('allow'), Promise.resolve(true)),
        isDenied: () => (calls.push('deny'), Promise.resolve(denied)),
        registry: (agentId) => (
          calls.push('registry'),
          Promise.resolve({
            agentId,
            ownerAccount: 'O',
            agentWallet: 'W1',
            registeredAt: '2026-12-01T00:00:00Z',
            status,
          })
        ),
        badgeValid: () => (calls.push('badge'), Promise.resolve(true)),
      },
      // Phase 3 freezes here; the test stands in for it.
      onRegistryInactive: (agentId, s) => {
        inactive.push(`${agentId}:${s}`);
        denied = true;
        return Promise.resolve();
      },
    });
    await w.tickFast();
    expect(calls).toEqual(['registry', 'allow', 'deny']);
    calls.length = 0;
    await w.tickSlow();
    expect(calls).toEqual(['badge', 'balance']);

    // Revoked: the freeze runs, and the view is read again at once, so it never shows active.
    status = 'revoked';
    calls.length = 0;
    await w.tickFast();
    expect(inactive).toEqual(['a:revoked']);
    expect(w.agentView('a')).toMatchObject({ registryStatus: 'revoked', denyListed: true });
    expect(calls).toEqual([
      'registry',
      'allow',
      'deny',
      'registry',
      'allow',
      'deny',
      'badge',
      'balance',
    ]);
  });
});
