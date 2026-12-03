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

function sources(
  opts: { account?: boolean; badge?: BadgeCheck | undefined; retry?: BadgeCheck | undefined } = {},
) {
  const calls: string[] = [];
  const s: CensusSources = {
    agentOf: () => Promise.reject(new Error('not used')),
    accountExists: (a) => {
      calls.push(`account:${a}`);
      return Promise.resolve(opts.account ?? true);
    },
    // The first ask has no timeout of its own; the retry asks with CARD_FETCH_RETRY's 45 s.
    checkBadge: (_agent, o) => {
      const retry = o.timeoutMs !== undefined;
      calls.push(retry ? `badgeRetry:${o.timeoutMs}` : 'badge');
      const answer = retry
        ? 'retry' in opts
          ? opts.retry
          : badge(true)
        : 'badge' in opts
          ? opts.badge
          : badge(true);
      return answer ? Promise.resolve(answer) : Promise.reject(new Error('no answer'));
    },
    sleep: (ms) => {
      calls.push(`sleep:${ms}`);
      return Promise.resolve();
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
      wallet: 'dedicated',
      walletIsAccount: true,
      badgeValid: true,
    });
    expect(r.checks.map((c) => c.id)).toEqual([
      'registry.found',
      'registry.active',
      'wallet.registered',
      'wallet.account',
      'badge.valid',
    ]);
    expect(calls).toEqual([`account:${WALLET}`, 'badge']);
  });

  it('uses the Desk check wording from kya-core', async () => {
    const r = await judgeAgent(1n, agent(), sources().s);
    expect(r.checks.find((c) => c.id === 'registry.active')?.detail).toBe(
      'The agent is active in the registry.',
    );
    expect(r.checks.find((c) => c.id === 'wallet.registered')?.detail).toBe(
      `The registered agent wallet is ${WALLET}.`,
    );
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

  it('fails an agent with no agentWallet at wallet.registered, as the Desk does', async () => {
    const { s, calls } = sources();
    const r = await judgeAgent(3n, agent({ agentWallet: undefined }), s);
    expect(r).toMatchObject({ passed: false, wallet: 'none', failedAt: 'wallet.registered' });
    expect(calls).toEqual([]);
  });

  it('fails a wallet that is not an account', async () => {
    const missing = sources({ account: false });
    expect(await judgeAgent(4n, agent(), missing.s)).toMatchObject({
      failedAt: 'wallet.account',
      walletIsAccount: false,
    });
    expect(missing.calls).toEqual([`account:${WALLET}`]);
  });

  it('records which badge checks failed, by name, and treats no answer as a failure', async () => {
    const invalid = sources({
      badge: badge(false, {
        status_active: true,
        badge_present: false,
        hash_matches_on_chain: false,
      }),
    });
    const r = await judgeAgent(5n, agent({ agentWallet: OWNER }), invalid.s);
    expect(r).toMatchObject({
      failedAt: 'badge.valid',
      wallet: 'owner',
      badgeValid: false,
      badgeChecksFailed: ['badge_present', 'hash_matches_on_chain'],
    });
    expect(invalid.calls).not.toContain('badgeRetry:45000');
    const down = sources({ badge: undefined });
    expect(await judgeAgent(6n, agent(), down.s)).toMatchObject({
      failedAt: 'badge.valid',
      badgeUnreachable: true,
    });
  });

  it('asks once more when the card was not fetched; the second answer counts', async () => {
    const notFetched = badge(false, { card_fetched: false });
    const recovered = sources({ badge: notFetched, retry: badge(true) });
    expect(await judgeAgent(7n, agent(), recovered.s)).toMatchObject({
      passed: true,
      cardFetchRetried: true,
    });
    expect(recovered.calls).toEqual([
      `account:${WALLET}`,
      'badge',
      'sleep:3000',
      'badgeRetry:45000',
    ]);

    const still = sources({ badge: notFetched, retry: notFetched });
    expect(await judgeAgent(8n, agent(), still.s)).toMatchObject({
      failedAt: 'badge.valid',
      cardFetchRetried: true,
      badgeChecksFailed: ['card_fetched'],
    });

    const silent = sources({ badge: notFetched, retry: undefined });
    expect(await judgeAgent(9n, agent(), silent.s)).toMatchObject({
      failedAt: 'badge.valid',
      badgeChecksFailed: ['card_fetched'],
    });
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
  it('counts the funnel, dedicated wallets among passes, and card fetch retries', async () => {
    const { s } = sources();
    const notFetched = badge(false, { card_fetched: false });
    const results = [
      await judgeAgent(1n, agent(), s),
      await judgeAgent(2n, agent({ status: 'revoked' }), s),
      await judgeAgent(3n, agent({ agentWallet: undefined }), s),
      await judgeAgent(
        4n,
        agent({ agentWallet: OWNER }),
        sources({ badge: badge(false, { badge_present: false }) }).s,
      ),
      await judgeAgent(5n, agent(), sources({ badge: notFetched, retry: badge(true) }).s),
      await judgeAgent(6n, agent(), sources({ badge: notFetched, retry: notFetched }).s),
    ];
    expect(summarize(results)).toEqual({
      registered: 6,
      active: 5,
      revoked: 1,
      walletNone: 1,
      walletIsOwner: 1,
      walletDedicated: 3,
      walletIsAccount: 4,
      badgeValid: 2,
      passTier1: 2,
      passWithDedicatedWallet: 2,
      stoppedAt: {
        'registry.found': 0,
        'registry.active': 1,
        'wallet.registered': 1,
        'wallet.account': 0,
        'badge.valid': 2,
      },
      cardFetch: { retried: 2, recovered: 1, stillFailing: 1 },
      badgeUnreachable: 0,
      badgeFailureReasons: { badge_present: 1, card_fetched: 1 },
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
