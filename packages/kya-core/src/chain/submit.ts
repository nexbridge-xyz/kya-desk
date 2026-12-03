/**
 * Send a signed account transaction, wait for finalization and turn the outcome into a TxRef:
 * success or rejected, with the reject reason in plain words and the CCDExplorer link.
 * A rejected transaction is still on chain (it paid its fee), so it has an explorer page too.
 */
import {
  RejectReasonTag,
  Transaction,
  TransactionHash,
  TransactionKindString,
  TransactionSummaryType,
  parseTokenModuleRejectReason,
} from '@concordium/web-sdk';
import type {
  AccountSigner,
  BlockItemSummary,
  ConcordiumGRPCClient,
  RejectReason,
} from '@concordium/web-sdk';
import type { TxRef } from '../types.js';
import type { ExplorerLinks } from './explorer.js';

export interface SubmitResult {
  ref: TxRef;
  /** The finalized summary, for callers that read events. */
  summary: BlockItemSummary;
}

/** Names for contract error codes, e.g. CIS-8004's `-4` -> "Unauthorized". */
export type ContractErrorNamer = (code: number) => string | undefined;

const json = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));

/** A readable reject reason for any account transaction. */
export function describeRejectReason(
  reason: RejectReason | null | undefined,
  nameContractError?: ContractErrorNamer,
): string {
  if (!reason) return 'rejected (reason not understood by this SDK version)';
  switch (reason.tag) {
    case RejectReasonTag.RejectedReceive: {
      const name = nameContractError?.(reason.rejectReason);
      return `contract <${reason.contractAddress.index},${reason.contractAddress.subindex}> rejected ${reason.receiveName.toString()} with code ${reason.rejectReason}${name ? ` (${name})` : ''}`;
    }
    case RejectReasonTag.TokenUpdateTransactionFailed: {
      const parsed = parseTokenModuleRejectReason(reason.contents);
      return `token ${reason.contents.tokenId.toString()}: ${parsed.type}${parsed.details ? ` ${json(parsed.details)}` : ''}`;
    }
    case RejectReasonTag.NonExistentTokenId:
      return `token does not exist: ${json(reason.contents)}`;
    default:
      return `${reason.tag}${'contents' in reason ? ` ${json(reason.contents)}` : ''}`;
  }
}

/** Waits for a sent transaction and builds its TxRef. */
export async function waitForOutcome(
  client: ConcordiumGRPCClient,
  hash: TransactionHash.Type,
  links: ExplorerLinks,
  opts: { timeoutMs?: number; nameContractError?: ContractErrorNamer } = {},
): Promise<SubmitResult> {
  const hex = TransactionHash.toHexString(hash);
  const outcome = await client.waitForTransactionFinalization(hash, opts.timeoutMs ?? 180_000);
  const summary = outcome.summary;
  if (!summary) throw new Error(`transaction ${hex} finalized with an unknown summary type`);
  const block = await client.getBlockInfo(outcome.blockHash);
  const base = {
    hash: hex,
    blockHash: outcome.blockHash.toString(),
    finalizedAt: block.blockSlotTime.toISOString(),
    explorerUrl: links.tx(hex),
  };
  if (
    summary.type === TransactionSummaryType.AccountTransaction &&
    summary.transactionType === TransactionKindString.Failed
  ) {
    return {
      ref: {
        ...base,
        outcome: 'rejected',
        rejectReason: describeRejectReason(summary.rejectReason, opts.nameContractError),
      },
      summary,
    };
  }
  return { ref: { ...base, outcome: 'success' }, summary };
}

/** Signs a built transaction with one account, sends it and waits for finalization. */
export async function signSendWait(
  client: ConcordiumGRPCClient,
  transaction: Transaction.Signable,
  signer: AccountSigner,
  links: ExplorerLinks,
  opts: { timeoutMs?: number; nameContractError?: ContractErrorNamer } = {},
): Promise<SubmitResult> {
  const finalized = await Transaction.signAndFinalize(transaction, signer);
  const hash = await client.sendTransaction(finalized);
  return waitForOutcome(client, hash, links, opts);
}
