/**
 * The buyer agent (agent #1679, wallet agent-a). Four operations, used by the MCP tools and the
 * CLI:
 * - status(): its tier, limits and status as the Desk lists them, and its balance;
 * - apply(): applies to the Desk for Tier 1 and signs the Desk's challenge with its own key;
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
  /** Signs a message with agent-a's key (a Concordium account message signature). */
  signMessage: (message: string) => Promise<unknown>;
  /** The registry agent this process is. Default #1679; tests set another. */
  agent?: { id: string; number: number };
  fetch?: typeof fetch;
  now?: () => Date;
}

type DeskListingRef = {
  agentId: string;
  agentWallet: string;
  tier: number;
  expiresAt: string;
  decision: { seq: number; hash: string };
};

type ListingRef = { agentId: string; tier: number; decision?: { seq: number; hash: string } };

interface DeskCheck {
  id: string;
  passed: boolean;
  detail: string;
}

/** What kya_apply returns: the decision and the first failed check, or why it stopped. */
export type ApplyResult =
  | {
      ok: true;
      /** already_listed: the Desk already lists this agent or wallet and changed nothing. */
      outcome: 'approved' | 'rejected' | 'already_listed';
      tier: number;
      /** The first check that failed, if any. */
      failed?: DeskCheck;
      checks: DeskCheck[];
      decision: { seq: number; hash: string };
      txs: Array<{ hash: string; outcome: string; explorerUrl: string }>;
      /** With already_listed: the listing the Desk keeps as it is, as the Desk names it. */
      alreadyListed?: { agentId: string; tier: number; decision?: { seq: number; hash: string } };
      limits?: unknown;
    }
  | {
      ok: false;
      /** Where it stopped: at /kya/apply, before signing, or at /kya/complete. */
      step: 'apply' | 'wallet' | 'complete';
      reason: string;
      failed?: DeskCheck;
      checks?: DeskCheck[];
      /** already_listed: the Desk already lists this agent or wallet; it wrote nothing. */
      outcome?: 'already_listed';
      /** With already_listed: the current listing, as the Desk names it. */
      listing?: DeskListingRef;
    };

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

  private get agentId(): string {
    return this.d.agent?.id ?? AGENT_ID;
  }

  private async deskPost(route: string, body: unknown): Promise<Record<string, unknown>> {
    const res = await this.fetch(`${this.d.settings.deskUrl}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!json || typeof json.ok !== 'boolean') {
      throw new Error(`the Desk answered ${route} with HTTP ${res.status} and no decision`);
    }
    return json;
  }

  /**
   * Applies for Tier 1 (self-serve): asks the Desk for a challenge, checks it names this agent's
   * own wallet, signs it with the agent's key in this process, and completes. Only the signature
   * leaves the process.
   *
   * For an agent or wallet the Desk already lists, the result reports the Desk's answer: a 409
   * already_listed at /kya/apply that names the listing (nothing written), or, if two
   * applications raced, an already_listed decision at /kya/complete.
   */
  async apply(): Promise<ApplyResult> {
    const agentId = this.agentId;
    const firstFailed = (checks: DeskCheck[] | undefined) => checks?.find((c) => !c.passed);

    const applied = await this.deskPost('/kya/apply', { agentId, tier: 1 });
    if (applied.ok !== true) {
      const checks = applied.checks as DeskCheck[] | undefined;
      const failed = firstFailed(checks);
      return {
        ok: false,
        step: 'apply',
        reason: String(applied.error),
        ...(failed ? { failed } : {}),
        ...(checks ? { checks } : {}),
        ...(applied.outcome === 'already_listed' ? { outcome: 'already_listed' as const } : {}),
        ...(applied.listing ? { listing: applied.listing as DeskListingRef } : {}),
      };
    }
    return this.completeChallenge(
      String(applied.applicationId),
      (applied.challenge as { message: string }).message,
    );
  }

  /**
   * Signs a Desk challenge and completes the application, for a challenge this agent asked for
   * or one the apply page started. It signs only a kya-desk challenge for this agent and its own
   * wallet.
   */
  async completeChallenge(applicationId: string, message: string): Promise<ApplyResult> {
    let c: { type?: unknown; agentId?: unknown; agentWallet?: unknown };
    try {
      c = JSON.parse(message) as typeof c;
    } catch {
      return {
        ok: false,
        step: 'wallet',
        reason: 'The challenge is not JSON; the agent does not sign it.',
      };
    }
    if (c.type !== 'kya-desk-challenge/v1' || c.agentId !== this.agentId) {
      return {
        ok: false,
        step: 'wallet',
        reason: `This is not a KYA Desk challenge for agent ${this.agentId}; the agent does not sign it.`,
      };
    }
    if (c.agentWallet !== this.d.self) {
      return {
        ok: false,
        step: 'wallet',
        reason: `The registry names wallet ${String(c.agentWallet)} for this agent; this agent holds ${this.d.self}, so it does not sign.`,
      };
    }
    const firstFailed = (checks: DeskCheck[] | undefined) => checks?.find((x) => !x.passed);
    const walletSignature = await this.d.signMessage(message);
    const done = await this.deskPost('/kya/complete', { applicationId, walletSignature });
    if (done.ok !== true) {
      const checks = done.checks as DeskCheck[] | undefined;
      const failed = firstFailed(checks);
      return {
        ok: false,
        step: 'complete',
        reason: String(done.error),
        ...(failed ? { failed } : {}),
        ...(checks ? { checks } : {}),
      };
    }
    const record = done.record as {
      tier: number;
      checks: DeskCheck[];
      txs: Array<{ hash: string; outcome: string; explorerUrl: string }>;
      limits?: unknown;
      alreadyListed?: ListingRef;
    };
    const failed = firstFailed(record.checks);
    return {
      ok: true,
      outcome: done.outcome as 'approved' | 'rejected' | 'already_listed',
      tier: record.tier,
      ...(failed ? { failed } : {}),
      checks: record.checks,
      decision: done.evidence as { seq: number; hash: string },
      txs: record.txs.map(({ hash, outcome, explorerUrl }) => ({ hash, outcome, explorerUrl })),
      ...(record.limits ? { limits: record.limits } : {}),
      ...(record.alreadyListed ? { alreadyListed: record.alreadyListed } : {}),
    };
  }

  async status() {
    const s = this.d.settings;
    const AGENT_ID = this.agentId;
    const [desk, balance] = await Promise.all([this.d.desk.status(AGENT_ID), this.d.balance()]);
    const spent = spentOn(this.d.log, s.asset, this.now());
    const listing = checkListing(desk.listing, this.d.self, this.now());
    return {
      agent: { number: this.d.agent?.number ?? AGENT_NUMBER, id: AGENT_ID, wallet: this.d.self },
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
    this.d.log.append('payment', payment, { agentId: this.agentId, at: this.now() });
  }
}
