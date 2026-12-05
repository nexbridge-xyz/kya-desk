import { describe, expect, it } from 'vitest';
import {
  notDeniedCheck,
  FakeRail,
  TESTNET_DEFAULTS,
  TIER_CHECKS,
  approvedLimits,
  badgeValidCheck,
  challengeMessage,
  dailyCapCheck,
  decideTier,
  planLoad,
  registryChecks,
  walletChallengeCheck,
  walletRegisteredCheck,
  yen,
} from '../src/index.js';
import type { CheckResult, RegistryAgent } from '../src/index.js';

const ISSUER = '37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj';
const AGENT = '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63';
const SELLER = '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2';
const OUTSIDER = '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o';
const NOW = new Date('2026-12-03T09:00:00.000Z');

describe('FakeRail follows the chain rules', () => {
  it('mints to the governance account without checking the allow list', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    expect((await rail.mint(yen(100_000))).outcome).toBe('success');
    expect(await rail.balanceOf(ISSUER)).toBe(yen(100_000));
    expect((await rail.info()).totalSupply).toBe(yen(100_000));
  });

  it('rejects transfers until sender and recipient are both on the allow list', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.mint(yen(1_000));
    const first = await rail.transfer({ to: AGENT, amount: yen(500) });
    expect(first.outcome).toBe('rejected');
    expect(first.rejectReason).toMatch(/sender not in allow list/);
    await rail.allow(ISSUER);
    expect((await rail.transfer({ to: AGENT, amount: yen(500) })).rejectReason).toMatch(
      /recipient not in allow list/,
    );
    await rail.allow(AGENT);
    const ok = await rail.transfer({ to: AGENT, amount: yen(500), memo: 'decision 0' });
    expect(ok.outcome).toBe('success');
    expect(ok.explorerUrl).toMatch(/^fake:\/\//);
    expect(await rail.balanceOf(AGENT)).toBe(yen(500));
  });

  it('keeps money inside the listed circle and freezes a denied wallet', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.mint(yen(1_000));
    for (const a of [ISSUER, AGENT, SELLER]) await rail.allow(a);
    await rail.transfer({ to: AGENT, amount: yen(500) });
    expect((await rail.transferFrom(AGENT, { to: SELLER, amount: yen(100) })).outcome).toBe(
      'success',
    );
    expect((await rail.transferFrom(AGENT, { to: OUTSIDER, amount: yen(1) })).rejectReason).toMatch(
      /recipient not in allow list/,
    );
    await rail.deny(AGENT);
    expect((await rail.transferFrom(AGENT, { to: SELLER, amount: yen(100) })).rejectReason).toMatch(
      /sender in deny list/,
    );
    expect((await rail.transfer({ to: AGENT, amount: yen(1) })).rejectReason).toMatch(
      /recipient in deny list/,
    );
    await rail.undeny(AGENT);
    await rail.disallow(AGENT);
    expect((await rail.transferFrom(AGENT, { to: SELLER, amount: yen(100) })).rejectReason).toMatch(
      /sender not in allow list/,
    );
    expect(await rail.balanceOf(AGENT)).toBe(yen(400));
  });

  it('rejects overdrafts, paused transfers and long memos', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    for (const a of [ISSUER, AGENT]) await rail.allow(a);
    expect((await rail.transfer({ to: AGENT, amount: yen(1) })).rejectReason).toMatch(
      /tokenBalanceInsufficient/,
    );
    await rail.mint(yen(10));
    await rail.setPaused(true);
    expect((await rail.transfer({ to: AGENT, amount: yen(1) })).rejectReason).toMatch(/paused/);
    await rail.setPaused(false);
    await expect(
      rail.transfer({ to: AGENT, amount: yen(1), memo: 'x'.repeat(256) }),
    ).rejects.toThrow(/memo/);
    expect(rail.ledger.filter((t) => t.ref.outcome === 'rejected')).toHaveLength(2);
  });

  it('records the recipient, amount and memo of each transfer, and the target of list updates', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.mint(yen(1_000));
    await rail.allow(ISSUER);
    await rail.allow(AGENT);
    await rail.transfer({ to: AGENT, amount: yen(500), memo: 'kya load 1' });
    await rail.transferFrom(AGENT, { to: SELLER, amount: yen(5), memo: 'x402 nonce 7' });
    const [mint, allowIssuer, , load, payment] = rail.ledger;
    expect(mint).toMatchObject({ operation: 'mint', sender: ISSUER, amount: yen(1_000) });
    expect(allowIssuer).toMatchObject({ operation: 'addAllowList', target: ISSUER });
    expect(load).toMatchObject({
      operation: 'transfer',
      sender: ISSUER,
      to: AGENT,
      amount: yen(500),
      memo: 'kya load 1',
    });
    expect(load?.ref.outcome).toBe('success');
    // A rejected transfer keeps what it asked for, as a rejected transaction does on chain.
    expect(payment).toMatchObject({
      sender: AGENT,
      to: SELLER,
      amount: yen(5),
      memo: 'x402 nonce 7',
    });
    expect(payment?.ref.outcome).toBe('rejected');
    expect(payment?.ref.rejectReason).toContain('recipient not in allow list');
    expect(
      rail.ledger.find((t) => t.operation === 'transfer' && t.memo === undefined),
    ).toBeUndefined();
  });

  it('gives every instance its own synthetic hashes, marked fake://', async () => {
    const [one, two] = [
      new FakeRail({ governanceAccount: ISSUER }),
      new FakeRail({ governanceAccount: ISSUER }),
    ];
    const [a, b] = [await one.allow(ISSUER), await two.allow(ISSUER)];
    expect(a.hash).not.toBe(b.hash);
    expect(a.explorerUrl).toBe(`fake://kyajpy/tx/${a.hash}`);
  });
});

describe('tier decisions', () => {
  const pass = (id: CheckResult['id']): CheckResult => ({ id, passed: true, detail: 'ok' });

  it('approves only when every required check passed', () => {
    for (const tier of [1, 2, 3] as const) {
      const all = TIER_CHECKS[tier].map(pass);
      expect(decideTier(tier, all).outcome).toBe('approved');
      const missingOne = all.slice(1);
      const d = decideTier(tier, missingOne);
      expect(d.outcome).toBe('rejected');
      expect(d.failed[0]).toMatchObject({
        id: 'registry.found',
        detail: 'This check did not run.',
      });
    }
  });

  it('rejects on any failing result, including a duplicate or an extra one', () => {
    const all = TIER_CHECKS[1].map(pass);
    expect(
      decideTier(1, [...all, { id: 'badge.valid', passed: false, detail: 'stale' }]).outcome,
    ).toBe('rejected');
    expect(
      decideTier(1, [...all, { id: 'owner.proof', passed: false, detail: 'bad' }]).outcome,
    ).toBe('rejected');
    expect(decideTier(2, all).failed.map((c) => c.id)).toContain('mandate.signature');
  });

  it('builds plain Tier 1 results', () => {
    const agent: RegistryAgent = {
      agentId: '8f06000000000000',
      ownerAccount: SELLER,
      registeredAt: NOW.toISOString(),
      status: 'revoked',
      revokedAt: NOW.toISOString(),
    };
    expect(registryChecks('8f06000000000000', undefined).map((c) => c.passed)).toEqual([
      false,
      false,
    ]);
    const active = registryChecks('8f06000000000000', agent)[1];
    expect(active?.passed).toBe(false);
    expect(active?.detail).toMatch(/revoked/);
    // No agentWallet: fails, with no owner-account stand-in; the agent is named by its number.
    expect(walletRegisteredCheck(agent)).toMatchObject({ passed: false });
    expect(walletRegisteredCheck(agent).detail).toMatch(
      /^Agent #1679 has no registered agent wallet/,
    );
    expect(registryChecks('8f06000000000000', agent)[0]?.detail).toMatch(/^Agent #1679 is in/);
    expect(walletRegisteredCheck({ ...agent, agentWallet: AGENT }, OUTSIDER).passed).toBe(false);
    expect(badgeValidCheck(undefined).passed).toBe(false);
    expect(dailyCapCheck(20, 20).passed).toBe(false);
    expect(dailyCapCheck(19, 20).passed).toBe(true);
  });

  it('accepts a challenge once, while open, with a valid signature', () => {
    const ok = { ok: true } as const;
    expect(walletChallengeCheck('open', ok, AGENT).passed).toBe(true);
    expect(walletChallengeCheck('used', ok, AGENT).detail).toMatch(/already been used/);
    expect(walletChallengeCheck('expired', ok, AGENT).passed).toBe(false);
    expect(walletChallengeCheck('unknown', ok, AGENT).passed).toBe(false);
    expect(walletChallengeCheck('open', { ok: false, reason: 'wrong key' }, AGENT).passed).toBe(
      false,
    );
    const msg = challengeMessage({
      agentId: '8f06000000000000',
      agentWallet: AGENT,
      deskNonce: 'ab'.repeat(32),
      expiresAt: NOW.toISOString(),
    });
    expect(JSON.parse(msg)).toMatchObject({ type: 'kya-desk-challenge/v1', agentWallet: AGENT });
  });
});

describe('limits and loads', () => {
  it('sets limits per tier, Tier 2 from the mandate within the tier bounds', () => {
    const t1 = approvedLimits(1, TESTNET_DEFAULTS, NOW);
    expect(t1).toMatchObject({ balanceCap: yen(1_000), firstLoad: yen(500) });
    expect(t1.expiresAt.toISOString()).toBe('2026-12-10T09:00:00.000Z');
    const t2 = approvedLimits(2, TESTNET_DEFAULTS, NOW, {
      balanceCap: yen(30_000),
      dailyLoad: yen(10_000),
      expiresAt: new Date('2027-01-02T00:00:00.000Z'),
    });
    expect(t2).toMatchObject({
      balanceCap: yen(30_000),
      dailyLoad: yen(10_000),
      firstLoad: yen(10_000),
    });
    expect(() => approvedLimits(2, TESTNET_DEFAULTS, NOW)).toThrow(/mandate/);
    expect(approvedLimits(3, TESTNET_DEFAULTS, NOW)).toMatchObject({
      balanceCap: 0n,
      firstLoad: 0n,
    });
  });

  it('refuses a load above the cap or the daily load', () => {
    const base = {
      balance: yen(25_000),
      balanceCap: yen(30_000),
      loadedToday: yen(5_000),
      dailyLoad: yen(10_000),
    };
    expect(planLoad({ ...base, requested: yen(5_000) })).toEqual({ ok: true, amount: yen(5_000) });
    expect(planLoad({ ...base, requested: yen(5_001) })).toMatchObject({
      ok: false,
      reason: /above the cap/,
    });
    expect(planLoad({ ...base, balance: 0n, requested: yen(5_001) })).toMatchObject({
      ok: false,
      reason: /daily load/,
    });
    expect(planLoad({ ...base, requested: 0n }).ok).toBe(false);
    expect(
      planLoad({
        balance: 0n,
        balanceCap: yen(1_000),
        loadedToday: yen(900),
        requested: yen(1_000),
      }).ok,
    ).toBe(true);
  });
});

describe('wallet.notDenied', () => {
  it('names the deny list the rail reads', () => {
    expect(notDeniedCheck('3abc', false).detail).toBe('3abc is not on the KYAJPY deny list.');
    expect(
      notDeniedCheck('3abc', true, 'the deny list of the KYAJPY contract token <13260,0>'),
    ).toMatchObject({
      passed: false,
      detail: '3abc is on the deny list of the KYAJPY contract token <13260,0>.',
    });
  });
});
