/**
 * The buyer agent (agent #1679, wallet agent-a). Three operations, used by the MCP tools and the
 * CLI:
 * - status(): its tier, limits and status as the Desk lists them, and its balance;
 * - quote(): buys USD/JPY demo data from the seller over x402;
 * - payments(): its own payment record.
 *
 * quote() pays only when the Desk lists the agent as active with this wallet, and the seller's
 * offer passes the agent's own checks (guard.ts). Payments run one at a time, so two calls never
 * race for the same account nonce.
 */
import { TESTNET_AGENTS, toDecimalString } from '@kya-desk/kya-core';
import type { EvidenceLog, ExplorerLinks } from '@kya-desk/kya-core';
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentPayload, SchemeNetworkClient } from '@x402/core/types';
import type { AgentSettings } from './config.js';
import type { DeskReader } from './desk.js';
import { checkListing, checkOffer } from './guard.js';
import { paymentsOf, spentOn } from './ledger.js';
import type { PaymentRecord } from './ledger.js';

/** Agent #1679 in the CIS-8004 registry <12802,0>. */
const { agentId: AGENT_ID, number: AGENT_NUMBER } = TESTNET_AGENTS.buyer;

export interface AgentDeps {
  settings: AgentSettings;
  /** agent-a's address. */
  self: string;
  desk: DeskReader;
  /** Balance of agent-a in the payment asset's smallest unit. */
  balance: () => Promise<bigint>;
  scheme: SchemeNetworkClient;
  log: EvidenceLog;
  links: ExplorerLinks;
  fetch?: typeof fetch;
  now?: () => Date;
}

export type QuoteResult =
  | {
      ok: true;
      data: unknown;
      payment: { tx: string; explorerUrl: string; amount: string; asset: string };
    }
  | { ok: false; paid: boolean; reason: string; tx?: string; explorerUrl?: string };

const PAID_REQUEST_TIMEOUT_MS = 120_000;

export class BuyerAgent {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly d: AgentDeps) {
    this.fetch = d.fetch ?? fetch;
    this.now = d.now ?? (() => new Date());
  }

  private display(amount: bigint): string {
    return `${toDecimalString(amount, this.d.settings.decimals)} ${this.d.settings.asset}`;
  }

  async status() {
    const s = this.d.settings;
    const [desk, balance] = await Promise.all([this.d.desk.status(AGENT_ID), this.d.balance()]);
    const spent = spentOn(this.d.log, s.asset, this.now());
    const listing = checkListing(desk.listing, this.d.self, this.now());
    return {
      agent: { number: AGENT_NUMBER, id: AGENT_ID, wallet: this.d.self },
      desk: desk.listing
        ? {
            tier: desk.listing.tier,
            status: desk.listing.status,
            limits: desk.listing.limits,
            canPay: listing.ok,
            ...(listing.ok ? {} : { reason: listing.reason }),
          }
        : { canPay: false, reason: desk.error ?? 'not listed by the Desk' },
      balance: {
        asset: s.asset,
        amount: this.display(balance),
        ...(s.asset === 'CCD' ? { note: 'CCD is a placeholder until KYAJPY is issued' } : {}),
      },
      spending: {
        perPaymentCap: this.display(s.maxPerPayment),
        dailyCap: this.display(s.maxPerDay),
        spentTodayUtc: this.display(spent),
      },
    };
  }

  payments(limit = 20) {
    const all = paymentsOf(this.d.log);
    return {
      chain: this.d.log.verify(),
      count: all.length,
      payments: all.slice(-limit).map((e) => ({
        seq: e.seq,
        at: e.at,
        outcome: e.payload.outcome,
        ...(e.payload.reason ? { reason: e.payload.reason } : {}),
        amount: this.display(BigInt(e.payload.amount)),
        payTo: e.payload.payTo,
        tx: e.payload.tx,
        explorerUrl: e.payload.explorerUrl,
      })),
    };
  }

  /** One payment at a time. */
  quote(): Promise<QuoteResult> {
    const run = this.queue.then(() => this.quoteOnce());
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async quoteOnce(): Promise<QuoteResult> {
    const s = this.d.settings;
    const desk = await this.d.desk.status(AGENT_ID);
    const listing = checkListing(desk.listing, this.d.self, this.now());
    if (!listing.ok) return { ok: false, paid: false, reason: desk.error ?? listing.reason };

    const first = await this.fetch(s.quoteUrl, { signal: AbortSignal.timeout(15_000) });
    if (first.status !== 402) {
      return {
        ok: false,
        paid: false,
        reason: `expected HTTP 402 from the seller, got ${first.status}`,
      };
    }
    const header = first.headers.get('payment-required');
    if (!header)
      return { ok: false, paid: false, reason: 'the 402 answer has no PAYMENT-REQUIRED header' };
    const required = decodePaymentRequiredHeader(header);
    const offer = required.accepts.find((a) => a.scheme === 'exact' && a.network === s.network);
    const spent = spentOn(this.d.log, s.asset, this.now());
    const verdict = checkOffer(offer, s, this.d.self, spent);
    if (!verdict.ok || !offer)
      return { ok: false, paid: false, reason: verdict.ok ? 'no offer' : verdict.reason };

    const signed = await this.d.scheme.createPaymentPayload(2, offer);
    const payload: PaymentPayload = {
      x402Version: 2,
      ...(required.resource ? { resource: required.resource } : {}),
      accepted: offer,
      payload: signed.payload,
    };
    const paid = await this.fetch(s.quoteUrl, {
      headers: { 'payment-signature': encodePaymentSignatureHeader(payload) },
      signal: AbortSignal.timeout(PAID_REQUEST_TIMEOUT_MS),
    });
    const body = (await paid.json().catch(() => ({}))) as {
      data?: unknown;
      payment?: { tx?: string };
      tx?: string;
      error?: string;
    };
    const tx = body.payment?.tx ?? body.tx;
    const base = {
      resource: s.quoteUrl,
      payTo: offer.payTo,
      asset: s.asset,
      amount: offer.amount,
      nonce: String(offer.extra.nonce),
    };
    if (paid.status === 200 && tx) {
      const explorerUrl = this.d.links.tx(tx);
      this.record({ ...base, outcome: 'served', tx, explorerUrl });
      return {
        ok: true,
        data: body.data,
        payment: { tx, explorerUrl, amount: this.display(BigInt(offer.amount)), asset: s.asset },
      };
    }
    const reason = body.error ?? `the seller answered HTTP ${paid.status}`;
    if (tx) {
      const explorerUrl = this.d.links.tx(tx);
      this.record({ ...base, outcome: 'paid-not-served', reason, tx, explorerUrl });
      return { ok: false, paid: true, reason, tx, explorerUrl };
    }
    return { ok: false, paid: false, reason };
  }

  private record(payment: PaymentRecord): void {
    this.d.log.append('payment', payment, { agentId: AGENT_ID, at: this.now() });
  }
}
