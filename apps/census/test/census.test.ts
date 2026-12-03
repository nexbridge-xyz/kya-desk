/** The census rules with scripted sources: no network. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BadgeCheck, RegistryAgent } from '@kya-desk/kya-core';
import { FileCache, cached } from '../src/cache.js';
import { findNewest, judgeAgent, summarize } from '../src/census.js';
import type { CensusSources } from '../src/census.js';

const OWNER = '4owner';
const WALLET = '3wallet';

const agent = (over: Partial<RegistryAgent> = {}): RegistryAgent => ({
  agentId: '0100000000000000',
  ownerAccount: OWNER,
  agentWallet: WALLET,
  registeredAt: '2026-12-01T00:00:00Z',
  status: 'active',
  ...over,
});

const badge = (valid: boolean, checks: Record<string, boolean> = {}): BadgeCheck => ({
  agentId: '0100000000000000',
  badgeValid: valid,
  checkedAt: '2026-12-03T00:00:00Z',
  details: { badge_valid: valid, checks },
  source: 'https://badge.invalid',
});

function sources(opts: { account?: boolean; badge?: BadgeCheck | undefined } = {}) {
  const calls: string[] = [];
  const s: CensusSources = {
    agentOf: () => Promise.reject(new Error('not used')),
    accountExists: (a) => {
      calls.push(`account:${a}`);
      return Promise.resolve(opts.account ?? true);
    },
    badge: () => {
      calls.push('badge');
      return Promise.resolve('badge' in opts ? opts.badge : badge(true));
    },
  };
  return { s, calls };
}

describe('judgeAgent', () => {
  it('passes an active agent whose wallet is an account and whose badge verifies', async () => {
    const { s, calls } = sources();
    const r = await judgeAgent(1n, agent(), s);
    expect(r).toMatchObject({
      passed: true,
      wallet: 'separate',
      walletIsAccount: true,
      badgeValid: true,
    });
    expect(r.checks.map((c) => c.id)).toEqual([
      'registry.active',
      'wallet.registered',
      'wallet.account',
      'badge.valid',
    ]);
    expect(calls).toEqual([`account:${WALLET}`, 'badge']);
  });

  it('stops at a revoked agent without asking the node or the badge service', async () => {
    const { s, calls } = sources();
    const r = await judgeAgent(
      2n,
      agent({ status: 'revoked', revokedAt: '2026-12-02T00:00:00Z' }),
      s,
    );
    expect(r).toMatchObject({ passed: false, failedAt: 'registry.active', status: 'revoked' });
    expect(calls).toEqual([]);
  });

  it('fails an agent with no agentWallet, and one whose wallet is not an account', async () => {
    const none = sources();
    expect(await judgeAgent(3n, agent({ agentWallet: undefined }), none.s)).toMatchObject({
      failedAt: 'wallet.registered',
      wallet: 'none',
    });
    expect(none.calls).toEqual([]);
    const missing = sources({ account: false });
    expect(await judgeAgent(4n, agent(), missing.s)).toMatchObject({
      failedAt: 'wallet.account',
      walletIsAccount: false,
    });
    expect(missing.calls).toEqual([`account:${WALLET}`]);
  });

  it('records which badge checks failed, by name, and treats no answer as a failure', async () => {
    const invalid = sources({
      badge: badge(false, { status_active: true, card_has_badge: false, hash_matches: false }),
    });
    const r = await judgeAgent(5n, agent({ agentWallet: OWNER }), invalid.s);
    expect(r).toMatchObject({
      failedAt: 'badge.valid',
      wallet: 'owner',
      badgeValid: false,
      badgeChecksFailed: ['card_has_badge', 'hash_matches'],
    });
    const down = sources({ badge: undefined });
    expect(await judgeAgent(6n, agent(), down.s)).toMatchObject({ failedAt: 'badge.valid' });
  });
});

describe('findNewest', () => {
  const upTo = (max: bigint) => {
    const asked: bigint[] = [];
    return {
      asked,
      exists: (n: bigint) => {
        asked.push(n);
        return Promise.resolve(n <= max);
      },
    };
  };

  it('finds the highest token number from zero and from a known one', async () => {
    const a = upTo(1680n);
    expect(await findNewest(a.exists)).toBe(1680n);
    expect(a.asked.length).toBeLessThan(30);
    const b = upTo(1700n);
    expect(await findNewest(b.exists, 1680n)).toBe(1700n);
    expect(b.asked.length).toBeLessThan(15);
  });

  it('starts again from zero if the known number no longer answers', async () => {
    expect(await findNewest(upTo(10n).exists, 50n)).toBe(10n);
  });
});

describe('summarize', () => {
  it('counts the funnel and the first failure of each agent', async () => {
    const { s } = sources();
    const results = [
      await judgeAgent(1n, agent(), s),
      await judgeAgent(2n, agent({ status: 'revoked' }), s),
      await judgeAgent(3n, agent({ agentWallet: undefined }), s),
      await judgeAgent(
        4n,
        agent({ agentWallet: OWNER }),
        sources({ badge: badge(false, { card_has_badge: false }) }).s,
      ),
    ];
    expect(summarize(results)).toEqual({
      registered: 4,
      active: 3,
      revoked: 1,
      withWallet: 2,
      walletIsOwner: 1,
      walletSeparate: 1,
      walletIsAccount: 2,
      badgeValid: 1,
      passTier1: 1,
      stoppedAt: {
        'registry.active': 1,
        'wallet.registered': 1,
        'wallet.account': 0,
        'badge.valid': 1,
      },
      badgeFailureReasons: { card_has_badge: 1 },
    });
  });
});

describe('FileCache', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps forever values past the TTL, drops others, skips failures, and survives a reload', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'census-'));
    const file = path.join(dir, 'cache.json');
    let now = 0;
    const cache = new FileCache(file, 1_000, () => now);
    let lookups = 0;
    const get = cached(
      cache,
      'x',
      (k: string) => k,
      (k: string) => {
        lookups++;
        return Promise.resolve(k === 'fail' ? undefined : k);
      },
      (v: string | undefined) => (v === undefined ? 'no' : v === 'keep' ? 'forever' : 'ttl'),
    );
    await get('keep');
    await get('brief');
    await get('fail');
    await get('fail');
    expect(lookups).toBe(4);
    now = 5_000;
    cache.save();
    const reloaded = new FileCache(file, 1_000, () => now);
    expect(reloaded.get('x:keep')).toEqual({ value: 'keep' });
    expect(reloaded.get('x:brief')).toBeUndefined();
    expect(reloaded.get('x:fail')).toBeUndefined();
  });
});
