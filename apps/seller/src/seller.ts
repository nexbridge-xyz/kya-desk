/**
 * The seller's sale flow for `GET /fx/usdjpy`, independent of the HTTP framework.
 *
 * It uses the official `x402ResourceServer` from `@x402/core` directly rather than its route
 * middleware, for two reasons read in the 2.33.0 source:
 * - the middleware matches a payment to the route's requirements with `extra` compared exactly,
 *   so a fresh nonce per 402 answer would never match; here the requirements are rebuilt with the
 *   nonce the buyer echoes, after the nonce is taken from our store;
 * - the middleware's default flow settles after the handler; here the data is returned only
 *   after settlement and after the seller has read the finalized transaction on chain.
 *
 * Order: nonce taken (single use, not expired) -> requirements match -> memo precheck on the
 * signed transaction -> facilitator verify -> facilitator settle -> chain read and checks ->
 * evidence entry -> data. Every attempt that reached settlement writes one evidence entry, served
 * or not, because money may have moved.
 */
import type { EvidenceLog, ExplorerLinks } from '@kya-desk/kya-core';
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from '@x402/core/http';
import type { x402ResourceServer } from '@x402/core/server';
import type { PaymentPayload, PaymentRequirements, SettleResponse } from '@x402/core/types';
import type { PaymentReader } from './chain.js';
import type { SellerSettings } from './config.js';
import { usdJpyDemo } from './fx.js';
import { MEMO_ENCODING, isNonce } from '@kya-desk/kya-core';
import type { NonceStore } from './nonces.js';
import { checkPayment, precheckSignedTransfer } from './payment.js';
import type { PaymentCheck } from './payment.js';

export const RESOURCE_PATH = '/fx/usdjpy';
export const PAYMENT_HEADER = 'payment-signature';

export interface SellerResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** One line of evidence/seller-log.<rail>.jsonl (kind "payment"). JSON-safe. */
export interface SaleRecord {
  resource: string;
  outcome: 'served' | 'not-served';
  reason?: string;
  nonce: string;
  payer: string;
  payTo: string;
  asset: string;
  amount: string;
  price: string;
  tx?: { hash: string; blockHash?: string; explorerUrl: string };
  sponsor?: string;
  /** Fee paid by the sponsor, in microCCD, as the chain recorded it. */
  sponsorFeeMicroCcd?: string;
  checks?: PaymentCheck[];
}

export interface SellerDeps {
  settings: SellerSettings;
  resourceServer: x402ResourceServer;
  nonces: NonceStore;
  reader: PaymentReader;
  log: EvidenceLog;
  links: ExplorerLinks;
  now?: () => Date;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class Seller {
  private readonly now: () => Date;

  constructor(private readonly d: SellerDeps) {
    this.now = d.now ?? (() => new Date());
  }

  private async requirementsFor(nonce: string): Promise<PaymentRequirements> {
    const s = this.d.settings;
    const [req] = await this.d.resourceServer.buildPaymentRequirements({
      scheme: 'exact',
      network: s.network as PaymentRequirements['network'],
      price: { amount: s.price.toString(), asset: s.asset },
      payTo: s.payTo,
      maxTimeoutSeconds: s.maxTimeoutSeconds,
      extra: { nonce, memo: MEMO_ENCODING },
    });
    if (!req) throw new Error('no payment requirements built');
    return req;
  }

  /** A 402 answer with a fresh nonce. */
  async paymentRequired(error?: string): Promise<SellerResponse> {
    const { nonce } = this.d.nonces.issue();
    const req = await this.requirementsFor(nonce);
    const body = await this.d.resourceServer.createPaymentRequiredResponse(
      [req],
      {
        url: `http://${this.d.settings.host}:${this.d.settings.port}${RESOURCE_PATH}`,
        description: `USD/JPY, demo data, not a market quote. Price ${this.d.settings.priceLabel}. The transfer must carry extra.nonce as its memo (CBOR text).`,
        mimeType: 'application/json',
      },
      error,
    );
    return {
      status: 402,
      headers: { 'payment-required': encodePaymentRequiredHeader(body) },
      body,
    };
  }

  async handle(paymentHeader: string | undefined): Promise<SellerResponse> {
    if (!paymentHeader) return this.paymentRequired();

    let payload: PaymentPayload;
    try {
      payload = decodePaymentSignatureHeader(paymentHeader);
    } catch {
      return this.paymentRequired('invalid_payment_header');
    }
    if (payload.x402Version !== 2) return this.paymentRequired('unsupported_x402_version');
    const nonce: unknown = payload.accepted?.extra?.nonce;
    if (!isNonce(nonce)) return this.paymentRequired('missing_nonce');
    const taken = this.d.nonces.take(nonce);
    if (!taken.ok) return this.paymentRequired(taken.reason);

    const required = await this.requirementsFor(nonce);
    const match = this.d.resourceServer.findMatchingRequirements([required], payload);
    if (!match) return this.paymentRequired('requirements_mismatch');

    const pre = precheckSignedTransfer(payload.payload, this.d.settings.asset, nonce);
    if (!pre.ok) return this.paymentRequired(pre.reason);

    const verified = await this.d.resourceServer.verifyPayment(payload, match);
    if (!verified.isValid || !verified.payer) {
      return this.paymentRequired(verified.invalidReason ?? 'payment_invalid');
    }
    const payer = verified.payer;
    const feePayer: unknown = match.extra?.feePayer;
    const sponsor = typeof feePayer === 'string' ? feePayer : '';
    const base = {
      resource: `GET ${RESOURCE_PATH}`,
      nonce,
      payer,
      payTo: match.payTo,
      asset: this.d.settings.asset,
      amount: this.d.settings.price.toString(),
      price: this.d.settings.priceLabel,
    };

    // A failed settle can come back as a thrown SettleError or as `success: false`. Either way, a
    // transaction hash means a transaction reached the chain and the sponsor paid its fee, so the
    // attempt is recorded.
    let settled: SettleResponse;
    try {
      settled = await this.d.resourceServer.settlePayment(payload, match);
    } catch (error) {
      const e = error as { transaction?: unknown; errorReason?: unknown };
      return this.settleFailed(
        base,
        typeof e.errorReason === 'string' ? e.errorReason : errorText(error),
        typeof e.transaction === 'string' ? e.transaction : '',
      );
    }
    if (!settled.success || !settled.transaction) {
      return this.settleFailed(base, settled.errorReason ?? 'unknown', settled.transaction);
    }

    const observed = await this.d.reader.read(settled.transaction);
    if (!observed) {
      this.record({
        ...base,
        outcome: 'not-served',
        reason: 'the transaction was not finalized in time',
        tx: this.txRef(settled.transaction),
      });
      return this.failure(
        504,
        'the payment transaction was not finalized in time',
        settled.transaction,
      );
    }
    const checks = checkPayment(
      {
        asset: this.d.settings.asset,
        amount: this.d.settings.price,
        payTo: match.payTo,
        nonce,
        payer,
        sponsor,
      },
      observed,
    );
    const record: SaleRecord = {
      ...base,
      outcome: checks.every((c) => c.passed) ? 'served' : 'not-served',
      tx: this.txRef(observed.hash, observed.blockHash),
      ...(observed.sponsor ? { sponsor: observed.sponsor } : {}),
      ...(observed.sponsorCost !== undefined
        ? { sponsorFeeMicroCcd: observed.sponsorCost.toString() }
        : {}),
      checks,
    };
    if (record.outcome !== 'served') {
      const failed = checks.filter((c) => !c.passed).map((c) => c.id);
      record.reason = `on-chain check failed: ${failed.join(', ')}`;
      this.record(record);
      return this.failure(402, record.reason, observed.hash);
    }
    const entry = this.record(record);
    return {
      status: 200,
      headers: { 'payment-response': encodePaymentResponseHeader(settled) },
      body: {
        data: usdJpyDemo(this.now()),
        payment: {
          tx: observed.hash,
          explorerUrl: this.d.links.tx(observed.hash),
          evidenceSeq: entry.seq,
        },
      },
    };
  }

  private settleFailed(
    base: Omit<SaleRecord, 'outcome'>,
    reason: string,
    tx: string,
  ): SellerResponse {
    if (tx) {
      this.record({
        ...base,
        outcome: 'not-served',
        reason: `settle failed: ${reason}`,
        tx: this.txRef(tx),
      });
    }
    return this.failure(502, `settlement failed: ${reason}`, tx);
  }

  private txRef(hash: string, blockHash?: string): SaleRecord['tx'] {
    return { hash, ...(blockHash ? { blockHash } : {}), explorerUrl: this.d.links.tx(hash) };
  }

  private record(sale: SaleRecord): { seq: number } {
    return this.d.log.append('payment', sale, { at: this.now() });
  }

  private failure(status: number, error: string, tx?: unknown): SellerResponse {
    const hash = typeof tx === 'string' && tx ? tx : undefined;
    return {
      status,
      headers: {},
      body: { error, ...(hash ? { tx: hash, explorerUrl: this.d.links.tx(hash) } : {}) },
    };
  }
}
