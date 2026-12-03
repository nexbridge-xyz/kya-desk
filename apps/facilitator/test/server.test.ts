import { describe, expect, it } from 'vitest';
import { FakeRail, TESTNET_DEFAULTS } from '@kya-desk/kya-core';
import type {
  PaymentPayload,
  PaymentRequirements,
  SchemeNetworkFacilitator,
  SettleResponse,
  VerifyResponse,
} from '@x402/core/types';
import { loadFacilitatorSettings } from '../src/config.js';
import { buildFacilitator } from '../src/facilitator.js';
import type { FacilitatorEvent } from '../src/facilitator.js';
import { PayerSettleLimiter } from '../src/limiter.js';
import { buildFacilitatorServer } from '../src/server.js';
import {
  AGENT_A,
  AGENT_B,
  DESK_OPS,
  ISSUER,
  NETWORK,
  SELLER,
  payload,
  requirements,
} from './fixtures.js';

/** Stands in for the official scheme: counts calls, so a test can prove no fee was spent. */
class StubScheme implements SchemeNetworkFacilitator {
  readonly scheme = 'exact';
  readonly caipFamily = 'ccd:*';
  verifies = 0;
  settles = 0;
  getExtra() {
    return { feePayer: DESK_OPS };
  }
  getSigners() {
    return [DESK_OPS];
  }
  verify(p: PaymentPayload): Promise<VerifyResponse> {
    this.verifies++;
    const sender = (p.payload as { signedTransaction: { header: { sender: string } } })
      .signedTransaction.header.sender;
    return Promise.resolve({ isValid: true, payer: sender });
  }
  settle(p: PaymentPayload, r: PaymentRequirements): Promise<SettleResponse> {
    this.settles++;
    return Promise.resolve({
      success: true,
      transaction: 'ab'.repeat(32),
      network: r.network,
      payer: (p.payload as { signedTransaction: { header: { sender: string } } }).signedTransaction
        .header.sender,
    });
  }
}

function setup(opts: { asset?: string; rail?: FakeRail; max?: number } = {}) {
  const scheme = new StubScheme();
  const events: FacilitatorEvent[] = [];
  const facilitator = buildFacilitator({
    scheme,
    policy: {
      network: NETWORK,
      asset: opts.asset ?? 'CCD',
      payTo: [SELLER],
      sponsor: DESK_OPS,
      ...(opts.rail ? { rail: opts.rail } : {}),
    },
    limiter: new PayerSettleLimiter({ max: opts.max ?? 10, windowMs: 60_000 }),
    onEvent: (e) => events.push(e),
  });
  const app = buildFacilitatorServer({
    facilitator,
    network: NETWORK,
    asset: 'CCD',
    sponsor: DESK_OPS,
  });
  return { app, scheme, events };
}

const body = (p: PaymentPayload, r: PaymentRequirements) => ({
  x402Version: 2,
  paymentPayload: p,
  paymentRequirements: r,
});

describe('facilitator HTTP API', () => {
  it('announces desk-ops as fee payer on /supported', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/supported' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: DESK_OPS } }],
      signers: { 'ccd:*': [DESK_OPS] },
    });
  });

  it('verifies and settles a CCD payment to the seller', async () => {
    const { app, scheme, events } = setup();
    const r = requirements();
    const v = await app.inject({
      method: 'POST',
      url: '/verify',
      payload: body(payload(AGENT_A), r),
    });
    expect(v.json()).toEqual({ isValid: true, payer: AGENT_A });
    const s = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: body(payload(AGENT_A), r),
    });
    expect(s.json()).toMatchObject({ success: true, payer: AGENT_A });
    expect(scheme.settles).toBe(1);
    expect(events.map((e) => `${e.phase}:${e.outcome}`)).toEqual([
      'verify:valid',
      'settle:valid',
      'settle:settled',
    ]);
    expect(events[1]?.listCheck).toMatch(/^not-applicable/);
  });

  it('refuses a KYAJPY payer off the allow list before the scheme runs: no fee spent', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.allow(AGENT_A);
    await rail.allow(SELLER);
    const { app, scheme } = setup({ asset: 'KYAJPY', rail });
    const r = requirements({ asset: 'KYAJPY', amount: '500' });
    const v = await app.inject({
      method: 'POST',
      url: '/verify',
      payload: body(payload(AGENT_B), r),
    });
    expect(v.json()).toMatchObject({ isValid: false, invalidReason: 'sender_not_in_allow_list' });
    const s = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: body(payload(AGENT_B), r),
    });
    expect(s.json()).toMatchObject({ success: false, errorReason: 'sender_not_in_allow_list' });
    expect(scheme.verifies).toBe(0);
    expect(scheme.settles).toBe(0);
  });

  it('re-reads the lists at settle time', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.allow(AGENT_A);
    await rail.allow(SELLER);
    const { app, scheme } = setup({ asset: 'KYAJPY', rail });
    const r = requirements({ asset: 'KYAJPY', amount: '500' });
    const v = await app.inject({
      method: 'POST',
      url: '/verify',
      payload: body(payload(AGENT_A), r),
    });
    expect(v.json()).toMatchObject({ isValid: true });
    await rail.deny(AGENT_A); // e.g. the watcher froze the wallet in between
    const s = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: body(payload(AGENT_A), r),
    });
    expect(s.json()).toMatchObject({ success: false, errorReason: 'sender_in_deny_list' });
    expect(scheme.settles).toBe(0);
  });

  it('limits sponsored settles per payer', async () => {
    const { app, scheme } = setup({ max: 1 });
    const r = requirements();
    const first = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: body(payload(AGENT_A), r),
    });
    expect(first.json()).toMatchObject({ success: true });
    const second = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: body(payload(AGENT_A), r),
    });
    expect(second.json()).toMatchObject({ success: false, errorReason: 'payer_rate_limited' });
    expect(scheme.settles).toBe(1);
  });

  it('answers 400 to malformed bodies and to x402 version 1', async () => {
    const { app, scheme } = setup();
    const bad = await app.inject({ method: 'POST', url: '/verify', payload: { x402Version: 2 } });
    expect(bad.statusCode).toBe(400);
    const v1 = await app.inject({
      method: 'POST',
      url: '/settle',
      payload: { ...body(payload(AGENT_A), requirements()), x402Version: 1 },
    });
    expect(v1.statusCode).toBe(400);
    expect(scheme.verifies + scheme.settles).toBe(0);
  });
});

describe('facilitator settings', () => {
  it('defaults to localhost:8412, CCD, the seller as the only recipient', () => {
    const s = loadFacilitatorSettings(TESTNET_DEFAULTS, {});
    expect(s).toMatchObject({ host: '127.0.0.1', port: 8412, asset: 'CCD', payTo: [SELLER] });
    expect(s.network).toBe(NETWORK);
  });

  it('refuses to listen beyond localhost while there is no authentication', () => {
    expect(() =>
      loadFacilitatorSettings(TESTNET_DEFAULTS, { KYA_FACILITATOR_HOST: '0.0.0.0' }),
    ).toThrow(/localhost only/);
  });

  it('accepts KYAJPY and refuses other assets', () => {
    expect(loadFacilitatorSettings(TESTNET_DEFAULTS, { KYA_X402_ASSET: 'KYAJPY' }).asset).toBe(
      'KYAJPY',
    );
    expect(() => loadFacilitatorSettings(TESTNET_DEFAULTS, { KYA_X402_ASSET: 'EUDemo' })).toThrow();
  });
});
