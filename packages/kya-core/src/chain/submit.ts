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
  TransactionStatusEnum,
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

export interface WaitOptions {
  /** How long to wait for finalization, in all. Default 180 s. */
  timeoutMs?: number;
  /** Pause between two status reads. Default 2 s: one read per testnet block. */
  pollMs?: number;
  nameContractError?: ContractErrorNamer;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Waits for a sent transaction and builds its TxRef. It reads the transaction's status from the
 * node (getBlockItemStatus) every `pollMs` until it is finalized or `timeoutMs` is used up, and a
 * read that fails is tried again at the next poll. Not the SDK's waitForTransactionFinalization:
 * its block stream ends at the client's 15 s call deadline, its error drops the hash, and its
 * timer keeps the process alive for the whole timeout after the answer has come.
 *
 * If the transaction is still not finalized when the time is up, the error names its hash and
 * link, so the caller, and the Desk's log, can look it up later. Once it is finalized, the outcome
 * is kept even if the block's time cannot be read before the time is up (no `finalizedAt` then).
 */
export async function waitForOutcome(
  client: ConcordiumGRPCClient,
  hash: TransactionHash.Type,
  links: ExplorerLinks,
  opts: WaitOptions = {},
): Promise<SubmitResult> {
  const hex = TransactionHash.toHexString(hash);
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const pollMs = opts.pollMs ?? 2_000;
  const end = Date.now() + timeoutMs;
  const waitOrGiveUp = async (): Promise<boolean> => {
    const left = end - Date.now();
    if (left <= 0) return false;
    await sleep(Math.min(pollMs, left));
    return true;
  };

  let outcome;
  for (;;) {
    let last: string;
    try {
      const status = await client.getBlockItemStatus(hash);
      if (status.status === TransactionStatusEnum.Finalized) {
        outcome = status.outcome;
        break;
      }
      last = `last status: ${status.status}`;
    } catch (e) {
      last = `last read failed: ${errorText(e)}`;
    }
    if (!(await waitOrGiveUp())) {
      throw new Error(
        `transaction ${hex} is not finalized after ${Math.round(timeoutMs / 1000)} s (${last}); ` +
          `look it up by its hash: ${links.tx(hex)}`,
      );
    }
  }

  const summary = outcome.summary;
  if (!summary) throw new Error(`transaction ${hex} finalized with an unknown summary type`);
  let finalizedAt: string | undefined;
  for (;;) {
    try {
      finalizedAt = (await client.getBlockInfo(outcome.blockHash)).blockSlotTime.toISOString();
      break;
    } catch {
      if (!(await waitOrGiveUp())) break;
    }
  }
  const base = {
    hash: hex,
    blockHash: outcome.blockHash.toString(),
    ...(finalizedAt ? { finalizedAt } : {}),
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
  opts: WaitOptions = {},
): Promise<SubmitResult> {
  const finalized = await Transaction.signAndFinalize(transaction, signer);
  const hash = await client.sendTransaction(finalized);
  return waitForOutcome(client, hash, links, opts);
}
