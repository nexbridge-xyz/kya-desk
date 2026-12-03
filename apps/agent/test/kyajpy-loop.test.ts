/**
 * The KYAJPY loop in one process, so that on issuance day the switch is a config change.
 *
 * Real code from all three apps: the agent (its memo client signs a real PLT tokenUpdate with an
 * offline key), the seller (402, nonce, memo precheck, x402ResourceServer, chain check) and the
 * facilitator (x402Facilitator with the sponsor policy and its list pre-check, over its HTTP
 * routes). Only the chain is replaced: FakeRail applies the signed transfer with the token's
 * allow and deny list rules, and the seller reads back the summary the chain would give,
 * with the memo as a CborMemo.
 */
import { mkdtempSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AccountAddress,
  Cbor,
  CborMemo,
  CcdAmount,
  SequenceNumber,
  TokenAmount,
  TokenId,
  TransactionEventTag,
  TransactionKindString,
  TransactionSummaryType,
  buildBasicAccountSigner,
} from '@concordium/web-sdk';
import type { BlockItemSummary, ConcordiumGRPCClient } from '@concordium/web-sdk';
import {
  EvidenceLog,
  FakeRail,
  TESTNET_ACCOUNTS,
  TESTNET_DEFAULTS,
  explorerLinks,
  yen,
} from '@kya-desk/kya-core';
import { ExactConcordiumScheme as ServerScheme } from '@x402/concordium/exact/server';
import { x402ResourceServer } from '@x402/core/server';
import type { FacilitatorClient } from '@x402/core/server';
import type {
  PaymentPayload,
  PaymentRequirements,
  SchemeNetworkFacilitator,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from '@x402/core/types';
import { buildFacilitator } from '../../facilitator/src/facilitator.js';
import type { FacilitatorEvent } from '../../facilitator/src/facilitator.js';
import { PayerSettleLimiter } from '../../facilitator/src/limiter.js';
import { buildFacilitatorServer } from '../../facilitator/src/server.js';
import { loadSellerSettings } from '../../seller/src/config.js';
import { NonceStore } from '../../seller/src/nonces.js';
import { observePayment } from '../../seller/src/payment.js';
import type { ObservedPayment } from '../../seller/src/payment.js';
import { Seller } from '../../seller/src/seller.js';
import type { SaleRecord } from '../../seller/src/seller.js';
import { buildSellerServer } from '../../seller/src/server.js';
import { BuyerAgent } from '../src/agent.js';
import { loadAgentSettings } from '../src/config.js';
import { ExactConcordiumMemoScheme } from '../src/scheme.js';
import { AGENT_WALLET, DESK_OPS, FakeDesk, NETWORK, SELLER_ACCOUNT } from './fakes.js';

const ISSUER = TESTNET_ACCOUNTS.issuer;
const KYA = { KYA_X402_ASSET: 'KYAJPY' };

interface SignedTokenUpdate {
  header: { sender: string };
  payload: { tokenId: string; operations: string };
}

type TransferOp = {
  transfer: {
    amount: { value: bigint; decimals: number };
    recipient: { address: AccountAddress.Type };
    memo?: CborMemo.Type;
  };
};

/**
 * Stands in for the official facilitator scheme and the chain behind it. It settles the signed
 * transaction on FakeRail. A transfer the token's rules reject is still "finalized" and charged
 * to the sponsor, as on chain: the official scheme then answers finalization_failed.
 */
class FakeRailChain implements SchemeNetworkFacilitator {
  readonly scheme = 'exact';
  readonly caipFamily = 'ccd:*';
  settles = 0;
  readonly summaries = new Map<string, BlockItemSummary>();

  constructor(private readonly rail: FakeRail) {}

  getExtra() {
    return { feePayer: DESK_OPS };
  }
  getSigners() {
    return [DESK_OPS];
  }
  verify(p: PaymentPayload): Promise<VerifyResponse> {
    return Promise.resolve({ isValid: true, payer: this.signed(p).header.sender });
  }
  async settle(p: PaymentPayload, r: PaymentRequirements): Promise<SettleResponse> {
    this.settles++;
    const tx = this.signed(p);
    const ops = Cbor.decode(
      Cbor.fromJSON(tx.payload.operations),
      'TokenOperation[]',
    ) as TransferOp[];
    const op = ops[0]!.transfer;
    const to = op.recipient.address;
    const memo = op.memo === undefined ? undefined : CborMemo.parse(op.memo);
    const ref = await this.rail.transferFrom(tx.header.sender, {
      to: to.address,
      amount: op.amount.value,
      ...(typeof memo === 'string' ? { memo } : {}),
    });
    this.summaries.set(ref.hash, {
      type: TransactionSummaryType.AccountTransaction,
      index: 0n,
      energyCost: 0n,
      hash: ref.hash,
      cost: 0n,
      sender: AccountAddress.fromBase58(tx.header.sender),
      sponsor: {
        sponsor: AccountAddress.fromBase58(DESK_OPS),
        // Fees differ per transaction (size, exchange rate); the fake varies them too.
        cost: CcdAmount.fromMicroCcd(5_000_000n + BigInt(this.settles) * 12_345n),
      },
      transactionType: TransactionKindString.TokenUpdate,
      ...(ref.outcome === 'success'
        ? {
            events: [
              {
                tag: TransactionEventTag.TokenTransfer,
                tokenId: TokenId.fromString(tx.payload.tokenId),
                from: { type: 'account', address: AccountAddress.fromBase58(tx.header.sender) },
                to: { type: 'account', address: to },
                amount: TokenAmount.create(op.amount.value, op.amount.decimals),
                ...(op.memo ? { memo: op.memo } : {}),
              },
            ],
          }
        : { rejectReason: { tag: 'TokenUpdateTransactionFailed' } }),
    } as unknown as BlockItemSummary);
    if (ref.outcome !== 'success') {
      return {
        success: false,
        errorReason: 'finalization_failed',
        transaction: ref.hash,
        network: r.network,
      };
    }
    return { success: true, transaction: ref.hash, network: r.network, payer: tx.header.sender };
  }

  private signed(p: PaymentPayload): SignedTokenUpdate {
    return (p.payload as { signedTransaction: SignedTokenUpdate }).signedTransaction;
  }
}

async function loop() {
  // The token, as the issuer will set it up: treasury minted, issuer, agent-a and seller allowed.
  const rail = new FakeRail({ governanceAccount: ISSUER });
  await rail.mint(yen(1_000));
  for (const a of [ISSUER, AGENT_WALLET, SELLER_ACCOUNT]) await rail.allow(a);
  await rail.transfer({ to: AGENT_WALLET, amount: yen(100) });

  // Facilitator: the real policy and HTTP routes; FakeRail behind the scheme.
  const chain = new FakeRailChain(rail);
  const events: FacilitatorEvent[] = [];
  const facilitatorApp = buildFacilitatorServer({
    facilitator: buildFacilitator({
      scheme: chain,
      policy: {
        network: NETWORK,
        asset: 'KYAJPY',
        payTo: [SELLER_ACCOUNT],
        sponsor: DESK_OPS,
        rail,
      },
      limiter: new PayerSettleLimiter({ max: 10, windowMs: 3_600_000 }),
      onEvent: (e) => events.push(e),
    }),
    network: NETWORK,
    asset: 'KYAJPY',
    sponsor: DESK_OPS,
  });

  /** The seller's HTTPFacilitatorClient, over the facilitator's routes. */
  const facilitatorClient: FacilitatorClient = {
    getSupported: async () =>
      (await facilitatorApp.inject({ method: 'GET', url: '/supported' })).json<SupportedResponse>(),
    verify: async (paymentPayload, paymentRequirements) =>
      (
        await facilitatorApp.inject({
          method: 'POST',
          url: '/verify',
          payload: { x402Version: 2, paymentPayload, paymentRequirements },
        })
      ).json<VerifyResponse>(),
    settle: async (paymentPayload, paymentRequirements) =>
      (
        await facilitatorApp.inject({
          method: 'POST',
          url: '/settle',
          payload: { x402Version: 2, paymentPayload, paymentRequirements },
        })
      ).json<SettleResponse>(),
  };

  // Seller: real code, KYAJPY settings.
  const sellerSettings = loadSellerSettings(TESTNET_DEFAULTS, KYA);
  const resourceServer = new x402ResourceServer(facilitatorClient).register(
    NETWORK,
    new ServerScheme(),
  );
  await resourceServer.initialize();
  const tmp = mkdtempSync(path.join(tmpdir(), 'kyajpy-loop-'));
  const sellerLog = new EvidenceLog(path.join(tmp, 'seller-log.plt.jsonl'));
  const seller = new Seller({
    settings: sellerSettings,
    resourceServer,
    nonces: new NonceStore(sellerSettings.maxTimeoutSeconds * 1000),
    reader: {
      read: (hash: string): Promise<ObservedPayment | undefined> => {
        const summary = chain.summaries.get(hash);
        return Promise.resolve(summary && observePayment(hash, 'cd'.repeat(32), summary));
      },
    },
    log: sellerLog,
    links: explorerLinks(),
  });
  const sellerApp = buildSellerServer({ seller, settings: sellerSettings, log: sellerLog });

  // Agent: real memo client with a throwaway key; the node only answers nonce and decimals.
  const node = {
    getNextAccountNonce: () => Promise.resolve({ nonce: SequenceNumber.create(1), allFinal: true }),
    getTokenInfo: () => Promise.resolve({ state: { decimals: 2 } }),
  } as unknown as ConcordiumGRPCClient;
  const agentLog = new EvidenceLog(path.join(tmp, 'agent-log.plt.jsonl'));
  const agent = new BuyerAgent({
    settings: loadAgentSettings(TESTNET_DEFAULTS, KYA),
    self: AGENT_WALLET,
    desk: new FakeDesk(),
    balance: () => rail.balanceOf(AGENT_WALLET),
    scheme: new ExactConcordiumMemoScheme(
      {
        address: AccountAddress.fromBase58(AGENT_WALLET),
        signer: buildBasicAccountSigner(randomBytes(32).toString('hex')),
      },
      node,
    ),
    log: agentLog,
    links: explorerLinks(),
    signMessage: () => Promise.reject(new Error('not used in this test')),
    fetch: async (_url: string | URL | Request, init?: RequestInit) => {
      const res = await sellerApp.inject({
        method: 'GET',
        url: '/fx/usdjpy',
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: Object.entries(res.headers).flatMap(([k, v]) =>
          typeof v === 'string' ? [[k, v] as [string, string]] : [],
        ),
      });
    },
  });

  return { rail, chain, events, agent, agentLog, sellerLog };
}

const sales = (log: EvidenceLog) => log.entries().map((e) => e.payload as SaleRecord);

describe('KYAJPY loop: agent, seller and facilitator together, FakeRail as the chain', () => {
  it('pays ¥5 with the nonce as CborMemo; the seller serves after checking the chain', async () => {
    const { rail, chain, events, agent, agentLog, sellerLog } = await loop();
    const result = await agent.quote();
    expect(result).toMatchObject({
      ok: true,
      data: { label: 'demo data, not a market quote' },
      payment: { amount: '5.00 KYAJPY', asset: 'KYAJPY' },
    });
    expect(await rail.balanceOf(AGENT_WALLET)).toBe(yen(95));
    expect(await rail.balanceOf(SELLER_ACCOUNT)).toBe(yen(5));

    const [sale] = sales(sellerLog);
    expect(sale).toMatchObject({
      outcome: 'served',
      asset: 'KYAJPY',
      amount: '500',
      payer: AGENT_WALLET,
    });
    expect(sale?.checks?.every((c) => c.passed)).toBe(true);
    expect(sale?.checks?.map((c) => c.id)).toContain('tx.memo');
    if (!sale?.tx) throw new Error('the sale has no transaction');
    const hash = sale.tx.hash;
    // The seller records the fee its own transaction paid, read from the chain, not a constant.
    const charged = (chain.summaries.get(hash) as unknown as { sponsor: { cost: CcdAmount.Type } })
      .sponsor.cost.microCcdAmount;
    expect(sale.sponsorFeeMicroCcd).toBe(charged.toString());
    // The memo the chain recorded is the nonce from the seller's 402 answer.
    const summary = chain.summaries.get(hash) as unknown as {
      events: Array<{ memo: CborMemo.Type }>;
    };
    expect(CborMemo.parse(summary.events[0]!.memo)).toBe(sale.nonce);

    const settled = events.find((e) => e.phase === 'settle' && e.outcome === 'settled');
    expect(settled).toMatchObject({ payer: AGENT_WALLET, transaction: hash });
    expect(events).toContainEqual(
      expect.objectContaining({ phase: 'settle', outcome: 'valid', listCheck: 'passed' }),
    );
    expect(agentLog.verify()).toMatchObject({ ok: true, count: 1 });
    expect(agent.payments().payments[0]).toMatchObject({
      outcome: 'served',
      amount: '5.00 KYAJPY',
    });
  });

  it('refuses a denied payer before the scheme runs: no transaction, no fee, nothing served', async () => {
    const { rail, chain, agent, agentLog, sellerLog } = await loop();
    await rail.deny(AGENT_WALLET);
    const result = await agent.quote();
    expect(result).toMatchObject({ ok: false, paid: false });
    expect(chain.settles).toBe(0);
    expect(await rail.balanceOf(AGENT_WALLET)).toBe(yen(100));
    expect(agentLog.entries()).toHaveLength(0);
    expect(sales(sellerLog).filter((s) => s.outcome === 'served')).toHaveLength(0);
  });

  it('refuses a payer removed from the allow list', async () => {
    const { rail, chain, agent } = await loop();
    await rail.disallow(AGENT_WALLET);
    expect(await agent.quote()).toMatchObject({ ok: false, paid: false });
    expect(chain.settles).toBe(0);
  });

  it('when the list changes after the pre-check, the chain still rejects; the seller does not serve', async () => {
    const { rail, chain, agent, agentLog, sellerLog } = await loop();
    // The pre-check passes, then the issuer pauses the token before the transfer lands.
    const settle = chain.settle.bind(chain);
    chain.settle = async (p, r) => {
      await rail.setPaused(true);
      return settle(p, r);
    };
    const result = await agent.quote();
    expect(result).toMatchObject({ ok: false, paid: true });
    expect(await rail.balanceOf(AGENT_WALLET)).toBe(yen(100));
    expect(sales(sellerLog)).toMatchObject([{ outcome: 'not-served' }]);
    expect(agentLog.entries()).toHaveLength(1);
  });
});
