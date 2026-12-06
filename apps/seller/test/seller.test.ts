import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceLog, TESTNET_DEFAULTS, explorerLinks } from '@kya-desk/kya-core';
import { ExactConcordiumScheme } from '@x402/concordium/exact/server';
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { x402ResourceServer } from '@x402/core/server';
import type { FacilitatorClient } from '@x402/core/server';
import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from '@x402/core/types';
import type { PaymentReader } from '../src/chain.js';
import { loadSellerSettings } from '../src/config.js';
import { DEMO_LABEL } from '../src/fx.js';
import { NonceStore } from '../src/nonces.js';
import type { ObservedPayment } from '../src/payment.js';
import { Seller } from '../src/seller.js';
import type { SaleRecord } from '../src/seller.js';
import { buildSellerServer } from '../src/server.js';
import { AGENT_A, DESK_OPS, NETWORK, SELLER, signedCcdTransfer } from './helpers.js';

const TX = 'ab'.repeat(32);

/** Stands in for the facilitator behind HTTPFacilitatorClient. */
class StubFacilitator implements FacilitatorClient {
  verifies = 0;
  settles = 0;
  settleResult: (r: PaymentRequirements) => SettleResponse = (r) => ({
    success: true,
    transaction: TX,
    network: r.network,
    payer: AGENT_A,
  });
  getSupported(): Promise<SupportedResponse> {
    return Promise.resolve({
      kinds: [
        {
          x402Version: 2,
          scheme: 'exact',
          network: NETWORK,
          extra: { feePayer: DESK_OPS },
        },
      ],
      extensions: [],
      signers: { 'ccd:*': [DESK_OPS] },
    });
  }
  verify(): Promise<VerifyResponse> {
    this.verifies++;
    return Promise.resolve({ isValid: true, payer: AGENT_A });
  }
  settle(_p: PaymentPayload, r: PaymentRequirements): Promise<SettleResponse> {
    this.settles++;
    return Promise.resolve(this.settleResult(r));
  }
}

class StubReader implements PaymentReader {
  observed: (hash: string) => ObservedPayment | undefined = () => undefined;
  read(hash: string) {
    return Promise.resolve(this.observed(hash));
  }
}

async function setup() {
  const settings = loadSellerSettings(TESTNET_DEFAULTS, {});
  const facilitator = new StubFacilitator();
  const resourceServer = new x402ResourceServer(facilitator).register(
    NETWORK,
    new ExactConcordiumScheme(),
  );
  await resourceServer.initialize();
  const reader = new StubReader();
  const log = new EvidenceLog(
    path.join(mkdtempSync(path.join(tmpdir(), 'seller-')), 'seller-log.ccd.jsonl'),
  );
  let now = Date.parse('2026-12-03T09:00:00.000Z');
  const nonces = new NonceStore(settings.maxTimeoutSeconds * 1000, { now: () => now });
  const seller = new Seller({
    settings,
    resourceServer,
    nonces,
    reader,
    log,
    links: explorerLinks(),
    now: () => new Date(now),
  });
  const app = buildSellerServer({ seller, settings, log });
  const advance = (ms: number) => {
    now += ms;
  };
  return { app, facilitator, reader, log, advance };
}

type App = Awaited<ReturnType<typeof setup>>['app'];

async function ask(app: App): Promise<PaymentRequired> {
  const res = await app.inject({ method: 'GET', url: '/fx/usdjpy' });
  expect(res.statusCode).toBe(402);
  const header = res.headers['payment-required'];
  expect(typeof header).toBe('string');
  return decodePaymentRequiredHeader(header as string);
}

async function pay(app: App, accepted: PaymentRequirements, memo: string | undefined) {
  const payload: PaymentPayload = {
    x402Version: 2,
    accepted,
    payload: await signedCcdTransfer(memo === undefined ? {} : { memo }),
  };
  return app.inject({
    method: 'GET',
    url: '/fx/usdjpy',
    headers: { 'payment-signature': encodePaymentSignatureHeader(payload) },
  });
}

const good = (nonce: string): ObservedPayment => ({
  hash: TX,
  blockHash: 'cd'.repeat(32),
  outcome: 'success',
  sender: AGENT_A,
  sponsor: DESK_OPS,
  sponsorCost: 1_000_000n,
  transfers: [{ asset: 'CCD', to: SELLER, amount: 50_000n, memo: nonce }],
});

const sales = (log: EvidenceLog) => log.entries().map((e) => e.payload as SaleRecord);

describe('seller: 402', () => {
  it('asks for 0.05 CCD to the seller, sponsored by desk-ops, with a nonce for the memo', async () => {
    const { app } = await setup();
    const required = await ask(app);
    const [accept] = required.accepts;
    expect(accept).toMatchObject({
      scheme: 'exact',
      network: NETWORK,
      amount: '50000',
      asset: 'CCD',
      payTo: SELLER,
      maxTimeoutSeconds: 120,
      extra: { feePayer: DESK_OPS, memo: 'cbor-text' },
    });
    expect(accept?.extra?.nonce).toMatch(/^kya-x402:/);
    expect(required.resource?.description).toMatch(/demo data, not a market quote/);
    const second = await ask(app);
    expect(second.accepts[0]?.extra?.nonce).not.toBe(accept?.extra?.nonce);
  });
});

describe('seller: paid request', () => {
  it('settles, reads the chain, logs the sale and serves labelled demo data', async () => {
    const { app, facilitator, reader, log } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const nonce = accept.extra.nonce as string;
    reader.observed = () => good(nonce);
    const res = await pay(app, accept, nonce);
    expect(res.statusCode).toBe(200);
    expect(res.headers['payment-response']).toBeTypeOf('string');
    const body = res.json<{
      data: { label: string; pair: string };
      payment: { explorerUrl: string };
    }>();
    expect(body.data).toMatchObject({ label: DEMO_LABEL, pair: 'USD/JPY' });
    expect(body.payment.explorerUrl).toBe(`https://ccdexplorer.io/testnet/transaction/${TX}`);
    expect(facilitator.settles).toBe(1);
    expect(log.verify()).toMatchObject({ ok: true, count: 1 });
    expect(sales(log)[0]).toMatchObject({
      outcome: 'served',
      nonce,
      payer: AGENT_A,
      payTo: SELLER,
      asset: 'CCD',
      amount: '50000',
      sponsor: DESK_OPS,
      sponsorFeeMicroCcd: '1000000',
    });
    expect(sales(log)[0]?.checks?.every((c) => c.passed)).toBe(true);
  });

  it('refuses a replay of the same payment: the nonce is used', async () => {
    const { app, facilitator, reader } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const nonce = accept.extra.nonce as string;
    reader.observed = () => good(nonce);
    expect((await pay(app, accept, nonce)).statusCode).toBe(200);
    const replay = await pay(app, accept, nonce);
    expect(replay.statusCode).toBe(402);
    expect(replay.json<PaymentRequired>().error).toBe('used_nonce');
    expect(facilitator.settles).toBe(1);
  });

  it('refuses an expired nonce and a nonce it never issued', async () => {
    const { app, facilitator, advance } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    advance(121_000);
    const late = await pay(app, accept, accept.extra.nonce as string);
    expect(late.json<PaymentRequired>().error).toBe('expired_nonce');
    const forged = {
      ...accept,
      extra: { ...accept.extra, nonce: 'kya-x402:AAAAAAAAAAAAAAAAAAAAAA' },
    };
    const unknown = await pay(app, forged, 'kya-x402:AAAAAAAAAAAAAAAAAAAAAA');
    expect(unknown.json<PaymentRequired>().error).toBe('unknown_nonce');
    expect(facilitator.verifies + facilitator.settles).toBe(0);
  });

  it('refuses a payment without the memo before anything is settled', async () => {
    const { app, facilitator, log } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const res = await pay(app, accept, undefined);
    expect(res.statusCode).toBe(402);
    expect(res.json<PaymentRequired>().error).toMatch(/^memo_missing/);
    expect(facilitator.settles).toBe(0);
    expect(log.entries()).toHaveLength(0);
  });

  it('refuses changed requirements, such as a lower price', async () => {
    const { app, facilitator } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const cheaper = { ...accept, amount: '1' };
    const res = await pay(app, cheaper, accept.extra.nonce as string);
    expect(res.json<PaymentRequired>().error).toBe('requirements_mismatch');
    expect(facilitator.settles).toBe(0);
  });

  it('does not serve when the chain disagrees, and records the paid attempt', async () => {
    const { app, reader, log } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const nonce = accept.extra.nonce as string;
    reader.observed = () => ({
      ...good(nonce),
      transfers: [{ asset: 'CCD', to: SELLER, amount: 50_000n }],
    });
    const res = await pay(app, accept, nonce);
    expect(res.statusCode).toBe(402);
    expect(res.json<{ error: string }>().error).toBe('on-chain check failed: tx.memo');
    expect(sales(log)[0]).toMatchObject({
      outcome: 'not-served',
      reason: 'on-chain check failed: tx.memo',
    });
  });

  it('records a settle that failed on chain (the sponsor paid the fee) and does not serve', async () => {
    const { app, facilitator, log } = await setup();
    facilitator.settleResult = (r) => ({
      success: false,
      transaction: TX,
      network: r.network,
      errorReason: 'finalization_failed',
    });
    const accept = (await ask(app)).accepts[0]!;
    const res = await pay(app, accept, accept.extra.nonce as string);
    expect(res.statusCode).toBe(502);
    expect(res.json<{ tx: string }>().tx).toBe(TX);
    expect(sales(log)[0]).toMatchObject({ outcome: 'not-served', tx: { hash: TX } });
    expect(sales(log)[0]?.reason).toMatch(/finalization_failed/);
  });

  it('does not serve a transaction that is not finalized in time', async () => {
    const { app, log } = await setup();
    const accept = (await ask(app)).accepts[0]!;
    const res = await pay(app, accept, accept.extra.nonce as string);
    expect(res.statusCode).toBe(504);
    expect(sales(log)[0]?.outcome).toBe('not-served');
  });
});

describe('seller settings', () => {
  it('prices 0.05 CCD by default and never calls CCD a placeholder', () => {
    const s = loadSellerSettings(TESTNET_DEFAULTS, {});
    expect(s).toMatchObject({ asset: 'CCD', price: 50_000n, rail: 'ccd' });
    expect(s.priceLabel).toBe('0.05 CCD (x402 payments in this build are in CCD)');
    expect(s.priceLabel).not.toMatch(/placeholder|until KYAJPY/i);
  });

  it('prices ¥5 in KYAJPY when switched, and stays on localhost', () => {
    const s = loadSellerSettings(TESTNET_DEFAULTS, { KYA_X402_ASSET: 'KYAJPY' });
    expect(s).toMatchObject({
      asset: 'KYAJPY',
      price: 500n,
      priceLabel: '¥5.00 KYAJPY',
      rail: 'plt',
    });
    expect(() => loadSellerSettings(TESTNET_DEFAULTS, { KYA_SELLER_HOST: '0.0.0.0' })).toThrow(
      /localhost/,
    );
    expect(() =>
      loadSellerSettings(TESTNET_DEFAULTS, { KYA_FACILITATOR_URL: 'https://x402.example.com' }),
    ).toThrow(/localhost/);
  });
});
