/**
 * Payment checks. The facilitator does not read memos, so the seller checks two things itself:
 *
 * 1. Before settling, that the buyer's signed transaction carries the 402 nonce as its memo
 *    (`precheckSignedTransfer`). Without this, a memo-less payment would settle, the buyer would
 *    have paid, and the seller would still refuse to serve.
 * 2. After settling, the finalized transaction as the chain recorded it (`checkPayment`): success,
 *    token, amount, recipient, sender, sponsor and memo. Only then is the data served.
 */
import {
  Cbor,
  CborMemo,
  TransactionEventTag,
  TransactionKindString,
  TransactionSummaryType,
} from '@concordium/web-sdk';
import type { BlockItemSummary } from '@concordium/web-sdk';
import { decodeMemo, decodeMemoHex } from '@kya-desk/kya-core';

export const CCD = 'CCD';

export interface ExpectedPayment {
  /** "CCD" or a PLT token id. */
  asset: string;
  /** Smallest unit: microCCD, or the token's smallest unit. */
  amount: bigint;
  payTo: string;
  nonce: string;
  /** The payer named in the verified payload. */
  payer: string;
  /** The facilitator's fee payer announced in the 402 answer. */
  sponsor: string;
}

/** A finalized transaction reduced to what a payment check needs. */
export interface ObservedPayment {
  hash: string;
  blockHash: string;
  outcome: 'success' | 'rejected';
  sender: string;
  sponsor?: string;
  /** Fee the sponsor paid, in microCCD. */
  sponsorCost?: bigint;
  /** One entry per transfer in the transaction. */
  transfers: Array<{ asset: string; to: string; amount: bigint; memo?: string }>;
}

export interface PaymentCheck {
  id:
    | 'tx.success'
    | 'tx.single'
    | 'tx.asset'
    | 'tx.amount'
    | 'tx.recipient'
    | 'tx.sender'
    | 'tx.sponsor'
    | 'tx.memo';
  passed: boolean;
  detail: string;
}

/** Strips the u16 length prefix of a serialized DataBlob (the JSON form of a CCD memo). */
function dataBlobContentHex(hex: string): string | undefined {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex) || hex.length < 4) return undefined;
  const length = parseInt(hex.slice(0, 4), 16);
  return hex.length === 4 + 2 * length ? hex.slice(4) : undefined;
}

/**
 * A memo as hex from the chain. Raw memo bytes are expected; a length-prefixed DataBlob is also
 * read, since a CBOR text string never starts with 0x00 and the two cannot be confused.
 */
export function memoFromChainHex(hex: string): string | undefined {
  const raw = decodeMemoHex(hex);
  if (raw !== undefined) return raw;
  const content = dataBlobContentHex(hex);
  return content === undefined ? undefined : decodeMemoHex(content);
}

export type Precheck = { ok: true } | { ok: false; reason: string };

/**
 * Reads the signed transaction in an `exact` payload (`payload.signedTransaction`, the JSON form
 * `Transaction.toJSON` produces) and checks that its single transfer carries `nonce` as its memo.
 */
export function precheckSignedTransfer(payload: unknown, asset: string, nonce: string): Precheck {
  const tx = (payload as { signedTransaction?: { payload?: Record<string, unknown> } } | undefined)
    ?.signedTransaction?.payload;
  if (!tx || typeof tx !== 'object') return { ok: false, reason: 'missing_signed_transaction' };
  if (asset.toUpperCase() === CCD) {
    if (tx.type !== 'transferWithMemo') {
      return { ok: false, reason: 'memo_missing: CCD payments must be a transferWithMemo' };
    }
    const content = typeof tx.memo === 'string' ? dataBlobContentHex(tx.memo) : undefined;
    const memo = content === undefined ? undefined : decodeMemoHex(content);
    return memo === nonce ? { ok: true } : { ok: false, reason: 'memo_mismatch' };
  }
  if (tx.type !== 'tokenUpdate' || typeof tx.operations !== 'string') {
    return { ok: false, reason: 'memo_missing: not a token transfer' };
  }
  let operations: unknown;
  try {
    operations = Cbor.decode(Cbor.fromJSON(tx.operations), 'TokenOperation[]');
  } catch {
    return { ok: false, reason: 'invalid_token_operations' };
  }
  if (!Array.isArray(operations) || operations.length !== 1) {
    return { ok: false, reason: 'unexpected_token_operations_count' };
  }
  const transfer = (operations[0] as { transfer?: { memo?: unknown } }).transfer;
  if (!transfer) return { ok: false, reason: 'unexpected_token_operation' };
  if (!CborMemo.instanceOf(transfer.memo)) return { ok: false, reason: 'memo_missing' };
  return decodeMemo(transfer.memo.content) === nonce
    ? { ok: true }
    : { ok: false, reason: 'memo_mismatch' };
}

/** Reduces a finalized summary to an ObservedPayment. Undefined if it is not an account transaction. */
export function observePayment(
  hash: string,
  blockHash: string,
  summary: BlockItemSummary,
): ObservedPayment | undefined {
  if (summary.type !== TransactionSummaryType.AccountTransaction) return undefined;
  const base = {
    hash,
    blockHash,
    sender: summary.sender.address,
    ...(summary.sponsor
      ? {
          sponsor: summary.sponsor.sponsor.address,
          sponsorCost: summary.sponsor.cost.microCcdAmount,
        }
      : {}),
  };
  switch (summary.transactionType) {
    case TransactionKindString.Failed:
      return { ...base, outcome: 'rejected', transfers: [] };
    case TransactionKindString.Transfer:
      return {
        ...base,
        outcome: 'success',
        transfers: [
          {
            asset: CCD,
            to: summary.transfer.to.address,
            amount: summary.transfer.amount.microCcdAmount,
          },
        ],
      };
    case TransactionKindString.TransferWithMemo: {
      const memo = memoFromChainHex(summary.memo.memo);
      return {
        ...base,
        outcome: 'success',
        transfers: [
          {
            asset: CCD,
            to: summary.transfer.to.address,
            amount: summary.transfer.amount.microCcdAmount,
            ...(memo !== undefined ? { memo } : {}),
          },
        ],
      };
    }
    case TransactionKindString.TokenUpdate: {
      const transfers: ObservedPayment['transfers'] = [];
      for (const event of summary.events ?? []) {
        if (!event || event.tag !== TransactionEventTag.TokenTransfer) continue;
        const to = event.to && 'address' in event.to ? event.to.address.address : '';
        const memo = event.memo ? decodeMemo(event.memo.content) : undefined;
        transfers.push({
          asset: event.tokenId.value,
          to,
          amount: event.amount.value,
          ...(memo !== undefined ? { memo } : {}),
        });
      }
      return { ...base, outcome: 'success', transfers };
    }
    default:
      return { ...base, outcome: 'success', transfers: [] };
  }
}

/** Every check must pass before the seller serves. */
export function checkPayment(expected: ExpectedPayment, observed: ObservedPayment): PaymentCheck[] {
  const t = observed.transfers;
  const one = t.length === 1 ? t[0] : undefined;
  const isCcd = expected.asset.toUpperCase() === CCD;
  const assetOk = one !== undefined && (isCcd ? one.asset === CCD : one.asset === expected.asset);
  return [
    {
      id: 'tx.success',
      passed: observed.outcome === 'success',
      detail: `the chain recorded the transaction as ${observed.outcome}`,
    },
    {
      id: 'tx.single',
      passed: one !== undefined,
      detail: `the transaction holds ${t.length} transfer(s); exactly one is expected`,
    },
    {
      id: 'tx.asset',
      passed: assetOk,
      detail: `asset ${one?.asset ?? 'none'}, expected ${expected.asset}`,
    },
    {
      id: 'tx.amount',
      passed: one !== undefined && one.amount === expected.amount,
      detail: `amount ${one?.amount.toString() ?? 'none'}, expected ${expected.amount.toString()}`,
    },
    {
      id: 'tx.recipient',
      passed: one !== undefined && one.to === expected.payTo,
      detail: `recipient ${one?.to ?? 'none'}, expected the seller ${expected.payTo}`,
    },
    {
      id: 'tx.sender',
      passed: observed.sender === expected.payer,
      detail: `sender ${observed.sender}, expected the verified payer ${expected.payer}`,
    },
    {
      id: 'tx.sponsor',
      passed: observed.sponsor === expected.sponsor,
      detail: `fee paid by ${observed.sponsor ?? 'the sender'}, expected the sponsor ${expected.sponsor}`,
    },
    {
      id: 'tx.memo',
      passed: one?.memo === expected.nonce,
      detail:
        one?.memo === undefined
          ? 'the transfer carries no readable memo'
          : one.memo === expected.nonce
            ? 'the memo equals the 402 nonce'
            : 'the memo does not equal the 402 nonce',
    },
  ];
}
