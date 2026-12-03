/** Fakes for the agent's unit tests: Desk, seller (as a fetch stub) and scheme. No network. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  EvidenceLog,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  TESTNET_DEFAULTS,
  explorerLinks,
} from '@kya-desk/kya-core';
import { encodePaymentRequiredHeader, decodePaymentSignatureHeader } from '@x402/core/http';
import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SchemeNetworkClient,
} from '@x402/core/types';
import { BuyerAgent } from '../src/agent.js';
import { loadAgentSettings } from '../src/config.js';
import type { DeskReader, DeskStatus } from '../src/desk.js';
import type { DeskListing } from '../src/guard.js';

export const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const DESK_OPS = TESTNET_ACCOUNTS['desk-ops'];
export const AGENT_WALLET = TESTNET_ACCOUNTS['agent-a'];
export const SELLER_ACCOUNT = TESTNET_ACCOUNTS.seller;
export const NOW = new Date('2026-12-03T09:00:00.000Z');
export const TX = 'ef'.repeat(32);

export const listing = (over: Partial<DeskListing> = {}): DeskListing => ({
  agentId: TESTNET_AGENTS.buyer.agentId,
  agentWallet: AGENT_WALLET,
  tier: 2,
  status: 'active',
  limits: { balanceCap: '5000.00', dailyLoad: '2000.00', expiresAt: '2027-01-01T00:00:00.000Z' },
  ...over,
});

export class FakeDesk implements DeskReader {
  answer: DeskStatus = { reachable: true, listing: listing() };
  status() {
    return Promise.resolve(this.answer);
  }
}

let nonceCounter = 0;
export const offer = (over: Partial<PaymentRequirements> = {}): PaymentRequirements => ({
  scheme: 'exact',
  network: NETWORK,
  amount: '50000',
  asset: 'CCD',
  payTo: SELLER_ACCOUNT,
  maxTimeoutSeconds: 120,
  extra: {
    nonce: `kya-x402:${String(nonceCounter++).padStart(22, 'A')}`,
    memo: 'cbor-text',
    feePayer: DESK_OPS,
  },
  ...over,
});

/**
 * A seller as seen through fetch: 402 with `offer` first, then the answer `paid` gives for the
 * payment it receives.
 */
export class FakeSeller {
  offer: () => PaymentRequirements = () => offer();
  paid: (payload: PaymentPayload) => { status: number; body: unknown } = () => ({
    status: 200,
    body: { data: { label: 'demo data, not a market quote' }, payment: { tx: TX } },
  });
  received: PaymentPayload[] = [];
  asked = 0;

  fetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const header = new Headers(init?.headers).get('payment-signature');
    if (!header) {
      this.asked++;
      const required: PaymentRequired = {
        x402Version: 2,
        resource: { url: 'http://127.0.0.1:8411/fx/usdjpy' },
        accepts: [this.offer()],
      };
      return Promise.resolve(
        new Response(JSON.stringify(required), {
          status: 402,
          headers: { 'payment-required': encodePaymentRequiredHeader(required) },
        }),
      );
    }
    const payload = decodePaymentSignatureHeader(header);
    this.received.push(payload);
    const { status, body } = this.paid(payload);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

/** Records what it was asked to sign. */
export class FakeScheme implements SchemeNetworkClient {
  readonly scheme = 'exact';
  signed: PaymentRequirements[] = [];
  createPaymentPayload(x402Version: number, requirements: PaymentRequirements) {
    this.signed.push(requirements);
    return Promise.resolve({ x402Version, payload: { signedTransaction: { fake: true } } });
  }
}

/** The Desk's POST routes as seen through fetch: answers set per route, requests recorded. */
export class FakeDeskHttp {
  answers: Record<string, unknown> = {};
  posted: Array<{ route: string; body: Record<string, unknown> }> = [];

  handles = (url: string): boolean => url.startsWith('http://127.0.0.1:8410/');

  fetch = (url: string, init?: RequestInit): Promise<Response> => {
    const route = url.replace('http://127.0.0.1:8410', '');
    this.posted.push({
      route,
      body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >,
    });
    const answer = this.answers[route];
    if (answer === undefined) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify(answer), { status: 200 }));
  };
}

/** Records what it was asked to sign; returns a well-formed signature map. */
export class FakeSigner {
  signed: string[] = [];
  sign = (message: string): Promise<unknown> => {
    this.signed.push(message);
    return Promise.resolve({ 0: { 0: 'ab'.repeat(64) } });
  };
}

export function makeAgent(opts: { now?: Date; env?: NodeJS.ProcessEnv; balance?: bigint } = {}) {
  const desk = new FakeDesk();
  const seller = new FakeSeller();
  const scheme = new FakeScheme();
  const deskHttp = new FakeDeskHttp();
  const signer = new FakeSigner();
  const log = new EvidenceLog(
    path.join(mkdtempSync(path.join(tmpdir(), 'agent-')), 'agent-log.ccd.jsonl'),
  );
  const settings = loadAgentSettings(TESTNET_DEFAULTS, opts.env ?? {});
  let now = opts.now ?? NOW;
  const agent = new BuyerAgent({
    settings,
    self: AGENT_WALLET,
    desk,
    balance: () => Promise.resolve(opts.balance ?? 19_999_000_000n),
    scheme,
    log,
    links: explorerLinks(),
    fetch: (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      return deskHttp.handles(u) ? deskHttp.fetch(u, init) : seller.fetch(url, init);
    },
    signMessage: signer.sign,
    now: () => now,
  });
  const setNow = (d: Date) => {
    now = d;
  };
  return { agent, desk, deskHttp, signer, seller, scheme, log, settings, setNow };
}
