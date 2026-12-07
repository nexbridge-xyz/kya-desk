import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockHash,
  ContractAddress,
  ReceiveName,
  RejectReasonTag,
  TransactionHash,
  TransactionKindString,
  TransactionStatusEnum,
  TransactionSummaryType,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { explorerLinks, waitForOutcome } from '../src/index.js';

const HEX = 'b3c55a1264ecd573498311bf04edaa09c2bf6eb37b60d2432cbeb6542353e443';
const BLOCK = 'ab'.repeat(32);
const hash = TransactionHash.fromHexString(HEX);
const links = explorerLinks('https://ccdexplorer.io/testnet');
const blockTime = { blockSlotTime: new Date('2026-12-07T06:16:35.033Z') };

const pending = { status: TransactionStatusEnum.Received };
const finalized = (summary: unknown) => ({
  status: TransactionStatusEnum.Finalized,
  outcome: { blockHash: BlockHash.fromHexString(BLOCK), summary },
});
const transfer = {
  type: TransactionSummaryType.AccountTransaction,
  transactionType: TransactionKindString.Transfer,
};
const rejectedTransfer = {
  type: TransactionSummaryType.AccountTransaction,
  transactionType: TransactionKindString.Failed,
  rejectReason: {
    tag: RejectReasonTag.RejectedReceive,
    contractAddress: ContractAddress.create(13260, 0),
    receiveName: ReceiveName.fromString('kyajpy_cis2.transfer'),
    rejectReason: -6,
  },
};

/** A node that gives each read the next answer in its list (the last one repeats); an Error is thrown. */
function node(statuses: unknown[], blocks: unknown[] = [blockTime]) {
  const calls = { status: 0, block: 0 };
  const next = (list: unknown[], i: number) => {
    const v = list[Math.min(i, list.length - 1)];
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  };
  const client = {
    getBlockItemStatus: () => next(statuses, calls.status++),
    getBlockInfo: () => next(blocks, calls.block++),
  } as unknown as ConcordiumGRPCClient;
  return { client, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('waitForOutcome', () => {
  it('keeps reading after a failed read and a pending status, then returns the outcome', async () => {
    const { client, calls } = node([new Error('read ECONNRESET'), pending, finalized(transfer)]);
    const { ref } = await waitForOutcome(client, hash, links, { pollMs: 1 });
    expect(ref).toEqual({
      hash: HEX,
      blockHash: BLOCK,
      finalizedAt: '2026-12-07T06:16:35.033Z',
      explorerUrl: links.tx(HEX),
      outcome: 'success',
    });
    expect(calls.status).toBe(3);
  });

  it("names the hash and its link when it is not finalized in time, with the node's last answer", async () => {
    const stillPending = waitForOutcome(node([pending]).client, hash, links, {
      timeoutMs: 30,
      pollMs: 5,
    });
    await expect(stillPending).rejects.toThrow(
      `transaction ${HEX} is not finalized after 0 s (last status: received); look it up by its hash: ${links.tx(HEX)}`,
    );
    const nodeDown = waitForOutcome(node([new Error('Deadline exceeded')]).client, hash, links, {
      timeoutMs: 30,
      pollMs: 5,
    });
    await expect(nodeDown).rejects.toThrow(/b3c55a12.*last read failed: Deadline exceeded/);
  });

  it("reads a rejected update's reason, with the contract's name for the code", async () => {
    const { ref } = await waitForOutcome(node([finalized(rejectedTransfer)]).client, hash, links, {
      nameContractError: (code) => (code === -6 ? 'operationNotPermitted' : undefined),
    });
    expect(ref.outcome).toBe('rejected');
    expect(ref.rejectReason).toBe(
      'contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted)',
    );
  });

  it("tries the block's time again, and keeps a finalized outcome even if it cannot be read", async () => {
    const retried = node([finalized(transfer)], [new Error('read ECONNRESET'), blockTime]);
    const first = await waitForOutcome(retried.client, hash, links, { pollMs: 1 });
    expect(first.ref.finalizedAt).toBe('2026-12-07T06:16:35.033Z');
    expect(retried.calls.block).toBe(2);
    const never = node([finalized(transfer)], [new Error('read ECONNRESET')]);
    const second = await waitForOutcome(never.client, hash, links, { timeoutMs: 20, pollMs: 5 });
    expect(second.ref).toEqual({
      hash: HEX,
      blockHash: BLOCK,
      explorerUrl: links.tx(HEX),
      outcome: 'success',
    });
  });

  it('leaves no timer behind once it has the outcome, so a script can exit at once', async () => {
    vi.useFakeTimers();
    const wait = waitForOutcome(node([pending, finalized(transfer)]).client, hash, links);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await wait).ref.outcome).toBe('success');
    expect(vi.getTimerCount()).toBe(0);
  });
});
