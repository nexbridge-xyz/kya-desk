import { describe, expect, it } from 'vitest';
import { TESTNET_DEFAULTS } from '@kya-desk/kya-core';
import { loadAgentSettings } from '../src/config.js';
import { checkListing, checkOffer } from '../src/guard.js';
import { AGENT_WALLET, DESK_OPS, NOW, TX, listing, makeAgent, offer } from './fakes.js';

const settings = loadAgentSettings(TESTNET_DEFAULTS, {});

describe('guard: Desk listing', () => {
  it('pays only while listed, active, with this wallet and unexpired', () => {
    expect(checkListing(listing(), AGENT_WALLET, NOW)).toEqual({ ok: true });
    expect(checkListing(undefined, AGENT_WALLET, NOW).ok).toBe(false);
    expect(checkListing(listing({ status: 'frozen' }), AGENT_WALLET, NOW)).toEqual({
      ok: false,
      reason: 'the Desk lists this agent as frozen',
    });
    expect(checkListing(listing({ agentWallet: DESK_OPS }), AGENT_WALLET, NOW).ok).toBe(false);
    const expired = listing({
      limits: { balanceCap: '1.00', expiresAt: '2026-12-01T00:00:00.000Z' },
    });
    expect(checkListing(expired, AGENT_WALLET, NOW).ok).toBe(false);
  });
});

describe('guard: the seller offer', () => {
  const refused = (o: Parameters<typeof checkOffer>[0], spent = 0n) => {
    const r = checkOffer(o, settings, AGENT_WALLET, spent);
    return r.ok ? undefined : r.reason;
  };

  it('accepts the seller offer at 0.05 CCD', () => {
    expect(refused(offer())).toBeUndefined();
  });

  it('refuses another recipient, asset, network or scheme', () => {
    expect(refused(offer({ payTo: DESK_OPS }))).toMatch(/not a known seller/);
    expect(refused(offer({ asset: 'KYAJPY' }))).toMatch(/pays in CCD only/);
    expect(refused(offer({ network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' }))).toMatch(/network/);
    expect(refused(offer({ scheme: 'upto' }))).toMatch(/scheme/);
  });

  it('refuses a price above the per-payment cap, or a payment past the daily cap', () => {
    expect(refused(offer({ amount: '50001' }))).toBe(
      'the price 0.050001 CCD is above the per-payment cap 0.050000 CCD',
    );
    expect(refused(offer(), 450_001n)).toBe(
      'paying 0.050000 CCD would pass the daily cap 0.500000 CCD (spent today, JST: 0.450001 CCD)',
    );
    expect(refused(offer(), 450_000n)).toBeUndefined();
    expect(refused(offer({ amount: '0' }))).toMatch(/zero/);
    expect(refused(offer({ amount: '1.5' }))).toMatch(/whole number/);
  });

  it('refuses an offer without a separate fee payer or without a nonce', () => {
    const o = offer();
    expect(refused({ ...o, extra: { ...o.extra, feePayer: AGENT_WALLET } })).toMatch(/fee payer/);
    expect(refused({ ...o, extra: { feePayer: DESK_OPS } })).toMatch(/nonce/);
    expect(refused(undefined)).toMatch(/no exact payment/);
  });
});

describe('buyer agent', () => {
  it('reports its status from the Desk, its balance and its caps', async () => {
    const { agent } = makeAgent();
    expect(await agent.status()).toMatchObject({
      agent: { number: 1679, id: '8f06000000000000', wallet: AGENT_WALLET },
      desk: { tier: 2, status: 'active', canPay: true },
      balance: { asset: 'CCD', amount: '19999.000000 CCD' },
      spending: {
        perPaymentCap: '0.050000 CCD',
        dailyCap: '0.500000 CCD',
        spentTodayJst: '0.000000 CCD',
      },
    });
  });

  it('pays the 402 offer it checked, and records the payment', async () => {
    const { agent, seller, scheme, log } = makeAgent();
    const result = await agent.quote();
    expect(result).toMatchObject({
      ok: true,
      data: { label: 'demo data, not a market quote' },
      payment: {
        tx: TX,
        explorerUrl: `https://ccdexplorer.io/testnet/transaction/${TX}`,
        amount: '0.050000 CCD',
      },
    });
    expect(scheme.signed).toHaveLength(1);
    expect(seller.received[0]?.accepted).toEqual(scheme.signed[0]);
    expect(log.verify()).toMatchObject({ ok: true, count: 1 });
    expect(agent.payments().payments[0]).toMatchObject({
      outcome: 'served',
      tx: TX,
      amount: '0.050000 CCD',
    });
  });

  it('does not even ask the seller when the Desk does not list it as active', async () => {
    const { agent, desk, seller, scheme } = makeAgent();
    desk.answer = { reachable: true, listing: listing({ status: 'frozen' }) };
    expect(await agent.quote()).toMatchObject({
      ok: false,
      paid: false,
      reason: /frozen/,
    });
    desk.answer = { reachable: false, error: 'the Desk is not reachable: ECONNREFUSED' };
    expect(await agent.quote()).toMatchObject({ ok: false, reason: /not reachable/ });
    expect(seller.asked).toBe(0);
    expect(scheme.signed).toHaveLength(0);
  });

  it('signs nothing when the offer breaks its rules', async () => {
    const { agent, seller, scheme } = makeAgent();
    seller.offer = () => offer({ amount: '5000000' });
    expect(await agent.quote()).toMatchObject({ ok: false, paid: false });
    expect(scheme.signed).toHaveLength(0);
  });

  it('stops at the daily cap: ten payments of 0.05 CCD, then no more that JST day', async () => {
    // 23:00 JST on 12/3. The cap counts the issuer's day (Asia/Tokyo), not the UTC day.
    const { agent, scheme, setNow } = makeAgent({ now: new Date('2026-12-03T14:00:00.000Z') });
    for (let i = 0; i < 10; i++) expect((await agent.quote()).ok).toBe(true);
    expect(await agent.quote()).toMatchObject({ ok: false, reason: /daily cap/ });
    expect(scheme.signed).toHaveLength(10);
    // 23:59 JST: still 12/3 in Tokyo.
    setNow(new Date('2026-12-03T14:59:00.000Z'));
    expect(await agent.quote()).toMatchObject({ ok: false, reason: /daily cap/ });
    // 00:00:01 JST on 12/4, still 12/3 in UTC: a new day for the cap.
    setNow(new Date('2026-12-03T15:00:01.000Z'));
    expect((await agent.quote()).ok).toBe(true);
  });

  it('records a payment that moved money but was not served', async () => {
    const { agent, seller, log } = makeAgent();
    seller.paid = () => ({
      status: 402,
      body: { error: 'on-chain check failed: tx.memo', tx: TX },
    });
    expect(await agent.quote()).toMatchObject({ ok: false, paid: true, tx: TX });
    expect(agent.payments().payments[0]).toMatchObject({
      outcome: 'paid-not-served',
      reason: 'on-chain check failed: tx.memo',
    });
    expect(log.entries()).toHaveLength(1);
  });

  it('records nothing when the seller refused before any money moved', async () => {
    const { agent, seller, log } = makeAgent();
    seller.paid = () => ({ status: 402, body: { error: 'used_nonce' } });
    expect(await agent.quote()).toMatchObject({ ok: false, paid: false, reason: 'used_nonce' });
    expect(log.entries()).toHaveLength(0);
  });

  it('runs payments one at a time', async () => {
    const { agent, seller } = makeAgent();
    let inFlight = 0;
    let maxInFlight = 0;
    const original = seller.paid;
    seller.paid = (p) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      inFlight--;
      return original(p);
    };
    const results = await Promise.all([agent.quote(), agent.quote(), agent.quote()]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(maxInFlight).toBe(1);
  });
});

describe('KYAJPY mode: a config change', () => {
  const KYA = { KYA_X402_ASSET: 'KYAJPY' };
  const kyaSettings = loadAgentSettings(TESTNET_DEFAULTS, KYA);
  const kyaOffer = () => offer({ asset: 'KYAJPY', amount: '500' });

  it('pays ¥5 a call and ¥50 a JST day, in KYAJPY only, logged to agent-log.plt.jsonl', () => {
    expect(kyaSettings).toMatchObject({
      asset: 'KYAJPY',
      decimals: 2,
      maxPerPayment: 500n,
      maxPerDay: 5000n,
      dayTimeZone: 'Asia/Tokyo',
    });
    expect(kyaSettings.logFile).toMatch(/evidence\/agent-log\.plt\.jsonl$/);
    expect(checkOffer(kyaOffer(), kyaSettings, AGENT_WALLET, 0n)).toEqual({ ok: true });
    expect(checkOffer(offer(), kyaSettings, AGENT_WALLET, 0n)).toMatchObject({
      ok: false,
      reason: /KYAJPY only/,
    });
    expect(
      checkOffer(offer({ asset: 'KYAJPY', amount: '501' }), kyaSettings, AGENT_WALLET, 0n).ok,
    ).toBe(false);
    expect(checkOffer(kyaOffer(), kyaSettings, AGENT_WALLET, 4501n).ok).toBe(false);
  });

  it('shows KYAJPY amounts with two decimals and no placeholder note', async () => {
    const { agent } = makeAgent({ env: KYA, balance: 1_000_00n });
    const status = await agent.status();
    expect(status.balance).toEqual({ asset: 'KYAJPY', amount: '1000.00 KYAJPY' });
    expect(status.spending).toEqual({
      perPaymentCap: '5.00 KYAJPY',
      dailyCap: '50.00 KYAJPY',
      spentTodayJst: '0.00 KYAJPY',
    });
  });
});
