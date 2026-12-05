/** The read-only KYAJPY preflight, against FakeRail and stub local services. */
import { describe, expect, it } from 'vitest';
import { FakeRail, TESTNET_ACCOUNTS, TESTNET_AGENTS, yen } from '@kya-desk/kya-core';
import type { PreflightDeps } from '../src/preflight.js';
import { runPreflight } from '../src/preflight.js';

const ISSUER = TESTNET_ACCOUNTS.issuer;
const BUYER = TESTNET_AGENTS.buyer;
const SELLER = TESTNET_AGENTS.seller;
const SPONSOR = TESTNET_ACCOUNTS['desk-ops'];
const NOW = new Date('2026-12-05T03:00:00.000Z');

const listing = (wallet: string, extra: Record<string, unknown> = {}) => ({
  ok: true,
  agent: {
    status: 'active',
    tier: 2,
    agentWallet: wallet,
    limits: { expiresAt: '2027-01-01T00:00:00.000Z' },
    ...extra,
  },
});

async function setup() {
  const rail = new FakeRail({ governanceAccount: ISSUER });
  await rail.mint(yen(1_000));
  for (const a of [ISSUER, BUYER.wallet, SELLER.wallet]) await rail.allow(a);
  await rail.transfer({ to: BUYER.wallet, amount: yen(100) });
  const answers: Record<string, unknown> = {
    'http://desk/kya/status': { ok: true, rail: 'plt', commit: 'abcdef0123', dirty: false },
    [`http://desk/kya/agents/${BUYER.agentId}`]: listing(BUYER.wallet),
    [`http://desk/kya/agents/${SELLER.agentId}`]: listing(SELLER.wallet, { tier: 3 }),
    'http://seller/health': { ok: true, asset: 'KYAJPY', payTo: SELLER.wallet },
    'http://fac/health': { ok: true, asset: 'KYAJPY', sponsor: SPONSOR },
  };
  const deps: PreflightDeps = {
    asset: 'KYAJPY',
    decimals: 2,
    price: yen(5),
    buyer: BUYER,
    seller: SELLER,
    sponsor: SPONSOR,
    ccdOf: (a) => Promise.resolve(a === SPONSOR ? 19_000_000_000n : 2_000_000n),
    minSponsorCcd: 1_000_000n,
    token: rail,
    getJson: (url) => Promise.resolve(answers[url]),
    deskUrl: 'http://desk',
    sellerUrl: 'http://seller',
    facilitatorUrl: 'http://fac',
    now: () => NOW,
  };
  return { rail, answers, deps };
}

const failed = (r: { checks: Array<{ id: string; passed: boolean }> }) =>
  r.checks.filter((c) => !c.passed).map((c) => c.id);

describe('KYAJPY preflight', () => {
  it('passes when the Desk, the token lists, the balances and the local services are ready', async () => {
    const { deps } = await setup();
    const r = await runPreflight(deps);
    expect(failed(r)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.checks.map((c) => c.id)).toEqual([
      'desk.rail',
      'desk.listsBuyer',
      'desk.listsSeller',
      'token.exists',
      'token.notPaused',
      'token.allowListOn',
      'buyer.allowed',
      'buyer.notDenied',
      'seller.allowed',
      'seller.notDenied',
      'buyer.balance',
      'sponsor.ccd',
      'seller.asset',
      'facilitator.asset',
    ]);
  });

  it('fails while the Desk still runs the fake rail and the seller is not listed on chain', async () => {
    const { deps, answers, rail } = await setup();
    answers['http://desk/kya/status'] = { ok: true, rail: 'fake', commit: '71ae302', dirty: false };
    await rail.disallow(SELLER.wallet);
    expect(failed(await runPreflight(deps))).toEqual(['desk.rail', 'seller.allowed']);
  });

  it('fails on a denied buyer, an empty wallet, a paused token and an expired listing', async () => {
    const { deps, answers, rail } = await setup();
    await rail.deny(BUYER.wallet);
    await rail.setPaused(true);
    answers[`http://desk/kya/agents/${BUYER.agentId}`] = listing(BUYER.wallet, {
      limits: { expiresAt: '2026-12-05T02:59:59.000Z' },
    });
    const r = await runPreflight({ ...deps, price: yen(1_000) });
    expect(failed(r)).toEqual([
      'desk.listsBuyer',
      'token.notPaused',
      'buyer.notDenied',
      'buyer.balance',
    ]);
  });

  it('fails when the token is not on chain or the local services run with CCD', async () => {
    const { deps, answers } = await setup();
    answers['http://seller/health'] = { ok: true, asset: 'CCD', payTo: SELLER.wallet };
    delete answers['http://fac/health'];
    const missing = {
      info: () => Promise.reject(new Error('token KYAJPY not found')),
      balanceOf: () => Promise.reject(new Error('token KYAJPY not found')),
      isAllowed: () => Promise.reject(new Error('token KYAJPY not found')),
      isDenied: () => Promise.reject(new Error('token KYAJPY not found')),
    };
    const r = await runPreflight({ ...deps, token: missing });
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.id === 'token.exists')?.detail).toMatch(/not found/);
    expect(r.checks.find((c) => c.id === 'buyer.notDenied')).toMatchObject({
      passed: false,
      detail: 'skipped: KYAJPY is not readable on chain',
    });
    expect(failed(r)).toContain('seller.asset');
    expect(failed(r)).toContain('facilitator.asset');
  });

  describe('CCD mode (fallback route)', () => {
    const ccdDeps = async () => {
      const { deps, answers } = await setup();
      answers['http://desk/kya/status'] = {
        ok: true,
        rail: 'cis2',
        commit: 'c15c2aa',
        dirty: false,
      };
      answers['http://seller/health'] = { ok: true, asset: 'CCD', payTo: SELLER.wallet };
      answers['http://fac/health'] = { ok: true, asset: 'CCD', sponsor: SPONSOR };
      const noToken = () => Promise.reject(new Error('CCD mode must not read a token'));
      return {
        deps: {
          ...deps,
          asset: 'CCD',
          decimals: 6,
          price: 50_000n,
          token: { info: noToken, balanceOf: noToken, isAllowed: noToken, isDenied: noToken },
        },
        answers,
      };
    };

    it('passes on a cis2 Desk with CCD services, without any token check', async () => {
      const { deps } = await ccdDeps();
      const r = await runPreflight(deps);
      expect(failed(r)).toEqual([]);
      expect(r.checks.map((c) => c.id)).toEqual([
        'desk.rail',
        'desk.listsBuyer',
        'desk.listsSeller',
        'buyer.balance',
        'sponsor.ccd',
        'seller.asset',
        'facilitator.asset',
      ]);
    });

    it('fails on the fake rail, a buyer without CCD and KYAJPY services', async () => {
      const { deps, answers } = await ccdDeps();
      answers['http://desk/kya/status'] = {
        ok: true,
        rail: 'fake',
        commit: 'aef4c97',
        dirty: false,
      };
      answers['http://seller/health'] = { ok: true, asset: 'KYAJPY', payTo: SELLER.wallet };
      const r = await runPreflight({
        ...deps,
        ccdOf: (a) => Promise.resolve(a === SPONSOR ? 19_000_000_000n : 10_000n),
      });
      expect(failed(r)).toEqual(['desk.rail', 'buyer.balance', 'seller.asset']);
    });
  });
});
