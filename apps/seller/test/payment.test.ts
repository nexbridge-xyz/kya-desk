import { describe, expect, it } from 'vitest';
import {
  AccountAddress,
  CborMemo,
  CcdAmount,
  TokenAmount,
  TokenId,
  TransactionEventTag,
  TransactionKindString,
  TransactionSummaryType,
  cborEncode,
} from '@concordium/web-sdk';
import type { BlockItemSummary } from '@concordium/web-sdk';
import { decodeMemo, decodeMemoHex, isNonce, memoBytes, newNonce } from '@kya-desk/kya-core';
import { NonceStore } from '../src/nonces.js';
import {
  checkPayment,
  memoFromChainHex,
  observePayment,
  precheckSignedTransfer,
} from '../src/payment.js';
import type { ExpectedPayment, ObservedPayment } from '../src/payment.js';
import {
  AGENT_A,
  AGENT_B,
  DESK_OPS,
  SELLER,
  signedCcdTransfer,
  signedPltTransfer,
} from './helpers.js';

const NONCE = 'kya-x402:AAAAAAAAAAAAAAAAAAAAAA';
const OTHER = 'kya-x402:BBBBBBBBBBBBBBBBBBBBBB';

describe('nonce and memo', () => {
  it('makes distinct nonces in the expected format, well under the memo limit', () => {
    const a = newNonce();
    expect(isNonce(a)).toBe(true);
    expect(a).not.toBe(newNonce());
    expect(memoBytes(a).length).toBeLessThan(255);
    expect(isNonce('kya-x402:short')).toBe(false);
    expect(isNonce(42)).toBe(false);
  });

  it('round-trips the memo as CBOR text, and rejects non-text CBOR', () => {
    expect(decodeMemo(memoBytes(NONCE))).toBe(NONCE);
    expect(decodeMemo(cborEncode(7))).toBeUndefined();
    expect(decodeMemo(Uint8Array.from([0xff]))).toBeUndefined();
    expect(decodeMemoHex('zz')).toBeUndefined();
  });

  it('uses the same bytes as a PLT CborMemo', () => {
    expect(Buffer.from(CborMemo.fromString(NONCE).content)).toEqual(Buffer.from(memoBytes(NONCE)));
  });

  it('reads a chain memo with or without the DataBlob length prefix', () => {
    const raw = Buffer.from(memoBytes(NONCE)).toString('hex');
    const prefixed = (raw.length / 2).toString(16).padStart(4, '0') + raw;
    expect(memoFromChainHex(raw)).toBe(NONCE);
    expect(memoFromChainHex(prefixed)).toBe(NONCE);
    expect(memoFromChainHex('0005' + raw)).toBeUndefined();
  });
});

describe('nonce store', () => {
  it('takes a nonce once, and refuses unknown, used and expired nonces', () => {
    let now = 1_000;
    const store = new NonceStore(120_000, { now: () => now });
    const { nonce, expiresAt } = store.issue();
    expect(expiresAt).toBe(121_000);
    expect(store.take(NONCE)).toEqual({ ok: false, reason: 'unknown_nonce' });
    expect(store.take(nonce)).toEqual({ ok: true, issuedAt: 1_000 });
    expect(store.take(nonce)).toEqual({ ok: false, reason: 'used_nonce' });
    const late = store.issue().nonce;
    now += 120_000;
    expect(store.take(late)).toEqual({ ok: false, reason: 'expired_nonce' });
  });

  it('caps open nonces', () => {
    const store = new NonceStore(60_000, { maxOpen: 2 });
    store.issue();
    store.issue();
    expect(() => store.issue()).toThrow(/too many/);
  });
});

describe('memo precheck on the signed transaction', () => {
  it('passes a CCD transferWithMemo carrying the nonce', async () => {
    expect(precheckSignedTransfer(await signedCcdTransfer({ memo: NONCE }), 'CCD', NONCE)).toEqual({
      ok: true,
    });
  });

  it('refuses a plain CCD transfer, as the official client builds it', async () => {
    expect(precheckSignedTransfer(await signedCcdTransfer(), 'CCD', NONCE)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^memo_missing/) as unknown,
    });
  });

  it('refuses a CCD memo with another nonce', async () => {
    expect(precheckSignedTransfer(await signedCcdTransfer({ memo: OTHER }), 'CCD', NONCE)).toEqual({
      ok: false,
      reason: 'memo_mismatch',
    });
  });

  it('passes a KYAJPY transfer with the nonce, refuses one without a memo or with two operations', async () => {
    expect(
      precheckSignedTransfer(await signedPltTransfer({ memo: NONCE }), 'KYAJPY', NONCE),
    ).toEqual({
      ok: true,
    });
    expect(precheckSignedTransfer(await signedPltTransfer(), 'KYAJPY', NONCE)).toEqual({
      ok: false,
      reason: 'memo_missing',
    });
    expect(
      precheckSignedTransfer(
        await signedPltTransfer({ memo: NONCE, operations: 2 }),
        'KYAJPY',
        NONCE,
      ),
    ).toEqual({ ok: false, reason: 'unexpected_token_operations_count' });
  });

  it('refuses the wrong transaction type for the asset, and junk', async () => {
    expect(precheckSignedTransfer(await signedPltTransfer({ memo: NONCE }), 'CCD', NONCE).ok).toBe(
      false,
    );
    expect(
      precheckSignedTransfer(await signedCcdTransfer({ memo: NONCE }), 'KYAJPY', NONCE).ok,
    ).toBe(false);
    expect(precheckSignedTransfer(undefined, 'CCD', NONCE).ok).toBe(false);
  });
});

/** Summaries shaped like the SDK's, built by hand. */
function ccdSummary(o: { memoHex?: string; to?: string; amount?: bigint; sponsor?: boolean }) {
  return {
    type: TransactionSummaryType.AccountTransaction,
    index: 0n,
    energyCost: 0n,
    hash: 'aa'.repeat(32),
    cost: 0n,
    sender: AccountAddress.fromBase58(AGENT_A),
    ...(o.sponsor === false
      ? {}
      : {
          sponsor: {
            sponsor: AccountAddress.fromBase58(DESK_OPS),
            cost: CcdAmount.fromMicroCcd(1_234_567n),
          },
        }),
    transactionType:
      o.memoHex === undefined
        ? TransactionKindString.Transfer
        : TransactionKindString.TransferWithMemo,
    transfer: {
      tag: TransactionEventTag.Transferred,
      amount: CcdAmount.fromMicroCcd(o.amount ?? 50_000n),
      to: AccountAddress.fromBase58(o.to ?? SELLER),
    },
    ...(o.memoHex === undefined
      ? {}
      : { memo: { tag: TransactionEventTag.TransferMemo, memo: o.memoHex } }),
  } as unknown as BlockItemSummary;
}

function pltSummary(o: { memo?: string; to?: string; amount?: bigint }) {
  return {
    type: TransactionSummaryType.AccountTransaction,
    index: 0n,
    energyCost: 0n,
    hash: 'bb'.repeat(32),
    cost: 0n,
    sender: AccountAddress.fromBase58(AGENT_A),
    sponsor: { sponsor: AccountAddress.fromBase58(DESK_OPS), cost: CcdAmount.fromMicroCcd(1n) },
    transactionType: TransactionKindString.TokenUpdate,
    events: [
      {
        tag: TransactionEventTag.TokenTransfer,
        tokenId: TokenId.fromString('KYAJPY'),
        from: { type: 'account', address: AccountAddress.fromBase58(AGENT_A) },
        to: { type: 'account', address: AccountAddress.fromBase58(o.to ?? SELLER) },
        amount: TokenAmount.create(o.amount ?? 500n, 2),
        ...(o.memo === undefined ? {} : { memo: CborMemo.fromString(o.memo) }),
      },
    ],
  } as unknown as BlockItemSummary;
}

const hex = (nonce: string) => Buffer.from(memoBytes(nonce)).toString('hex');

describe('reading the finalized transaction', () => {
  it('reads a sponsored CCD transfer with memo', () => {
    expect(
      observePayment('aa'.repeat(32), 'cc'.repeat(32), ccdSummary({ memoHex: hex(NONCE) })),
    ).toEqual({
      hash: 'aa'.repeat(32),
      blockHash: 'cc'.repeat(32),
      outcome: 'success',
      sender: AGENT_A,
      sponsor: DESK_OPS,
      sponsorCost: 1_234_567n,
      transfers: [{ asset: 'CCD', to: SELLER, amount: 50_000n, memo: NONCE }],
    });
  });

  it('reads a KYAJPY token transfer event with memo', () => {
    const observed = observePayment('bb'.repeat(32), 'cc'.repeat(32), pltSummary({ memo: NONCE }));
    expect(observed?.transfers).toEqual([
      { asset: 'KYAJPY', to: SELLER, amount: 500n, memo: NONCE },
    ]);
  });
});

describe('payment checks', () => {
  const expected: ExpectedPayment = {
    asset: 'CCD',
    amount: 50_000n,
    payTo: SELLER,
    nonce: NONCE,
    payer: AGENT_A,
    sponsor: DESK_OPS,
  };
  const failed = (o: ObservedPayment, e: ExpectedPayment = expected) =>
    checkPayment(e, o)
      .filter((c) => !c.passed)
      .map((c) => c.id);
  const observe = (s: BlockItemSummary) => observePayment('aa'.repeat(32), 'cc'.repeat(32), s)!;

  it('passes the right payment', () => {
    expect(failed(observe(ccdSummary({ memoHex: hex(NONCE) })))).toEqual([]);
    const kya = { ...expected, asset: 'KYAJPY', amount: 500n };
    expect(failed(observe(pltSummary({ memo: NONCE })), kya)).toEqual([]);
  });

  it('fails on a missing or wrong memo', () => {
    expect(failed(observe(ccdSummary({})))).toEqual(['tx.memo']);
    expect(failed(observe(ccdSummary({ memoHex: hex(OTHER) })))).toEqual(['tx.memo']);
  });

  it('fails on amount, recipient, sender and sponsor', () => {
    expect(failed(observe(ccdSummary({ memoHex: hex(NONCE), amount: 49_999n })))).toEqual([
      'tx.amount',
    ]);
    expect(failed(observe(ccdSummary({ memoHex: hex(NONCE), to: AGENT_B })))).toEqual([
      'tx.recipient',
    ]);
    expect(
      failed(observe(ccdSummary({ memoHex: hex(NONCE) })), { ...expected, payer: AGENT_B }),
    ).toEqual(['tx.sender']);
    expect(failed(observe(ccdSummary({ memoHex: hex(NONCE), sponsor: false })))).toEqual([
      'tx.sponsor',
    ]);
  });

  it('fails when a CCD payment arrives for a KYAJPY price, and on a rejected transaction', () => {
    const kya = { ...expected, asset: 'KYAJPY', amount: 50_000n };
    expect(failed(observe(ccdSummary({ memoHex: hex(NONCE) })), kya)).toEqual(['tx.asset']);
    const rejected: ObservedPayment = {
      hash: 'aa'.repeat(32),
      blockHash: 'cc'.repeat(32),
      outcome: 'rejected',
      sender: AGENT_A,
      sponsor: DESK_OPS,
      transfers: [],
    };
    expect(failed(rejected)).toEqual([
      'tx.success',
      'tx.single',
      'tx.asset',
      'tx.amount',
      'tx.recipient',
      'tx.memo',
    ]);
  });
});
