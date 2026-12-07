/**
 * Cis2Rail with a scripted gRPC client: what it asks the node, what it signs and sends, and how
 * it reads the outcome. No network and no real key: a throwaway signer stands in for the issuer.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AccountAddress,
  ContractAddress,
  Energy,
  Parameter,
  RejectReasonTag,
  ReturnValue,
  SequenceNumber,
  TransactionHash,
  TransactionKindString,
  TransactionStatusEnum,
  TransactionSummaryType,
  buildBasicAccountSigner,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { TESTNET_ACCOUNTS, explorerLinks, memoBytes } from '@kya-desk/kya-core';
import {
  Cis2Rail,
  encodeTransfer,
  encodeUpdateList,
  nameCis2Error,
  transferCis2,
} from '../src/index.js';

const CONTRACT = ContractAddress.create(9000, 0);
const AGENT = TESTNET_ACCOUNTS['agent-a'];
const SELLER = TESTNET_ACCOUNTS.seller;
const ISSUER = TESTNET_ACCOUNTS.issuer;

const throwaway = (address: string) => ({
  address: AccountAddress.fromBase58(address),
  signer: buildBasicAccountSigner(randomBytes(32).toString('hex')),
});

const bytesOf = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

interface Invocation {
  method: string;
  invoker?: string;
  parameter: string;
}

/** A node that answers views from a table and lets each update succeed or reject. */
class ScriptedNode {
  invocations: Invocation[] = [];
  sent: Array<{ payload: Record<string, unknown>; header: Record<string, unknown> }> = [];
  views: Record<string, string> = {};
  /** Reject code per entrypoint, both in the dry run and on chain. */
  rejects: Record<string, number> = {};

  private entry(method: string) {
    return method.split('.')[1] ?? method;
  }

  client = {
    invokeContract: (a: {
      method: { toString(): string };
      invoker?: AccountAddress.Type;
      parameter?: Parameter.Type;
    }) => {
      const method = a.method.toString();
      this.invocations.push({
        method,
        ...(a.invoker ? { invoker: AccountAddress.toBase58(a.invoker) } : {}),
        parameter: a.parameter ? toHex(Uint8Array.from(Parameter.toBuffer(a.parameter))) : '',
      });
      const code = this.rejects[this.entry(method)];
      if (code !== undefined) {
        return Promise.resolve({
          tag: 'failure',
          usedEnergy: Energy.create(300n),
          reason: { tag: RejectReasonTag.RejectedReceive, rejectReason: code },
        });
      }
      const view = this.views[this.entry(method)];
      return Promise.resolve({
        tag: 'success',
        usedEnergy: Energy.create(1_000n),
        ...(view !== undefined
          ? { returnValue: ReturnValue.fromBuffer(bytesOf(view).buffer) }
          : {}),
      });
    },
    getNextAccountNonce: () => Promise.resolve({ nonce: SequenceNumber.create(7), allFinal: true }),
    sendTransaction: (t: { payload: Record<string, unknown>; header: Record<string, unknown> }) => {
      this.sent.push(t);
      return Promise.resolve(TransactionHash.fromHexString('ab'.repeat(32)));
    },
    getBlockItemStatus: () => {
      const last = this.sent.at(-1)!;
      const entry = String(last.payload.receiveName).split('.')[1] ?? '';
      const code = this.rejects[entry];
      const outcome = {
        blockHash: { toString: () => 'cd'.repeat(32) },
        summary: {
          type: TransactionSummaryType.AccountTransaction,
          transactionType:
            code === undefined ? TransactionKindString.Update : TransactionKindString.Failed,
          ...(code === undefined
            ? {}
            : {
                rejectReason: {
                  tag: RejectReasonTag.RejectedReceive,
                  rejectReason: code,
                  contractAddress: { index: 9000n, subindex: 0n },
                  receiveName: { toString: () => String(last.payload.receiveName) },
                },
              }),
        },
      };
      return Promise.resolve({ status: TransactionStatusEnum.Finalized, outcome });
    },
    getBlockInfo: () => Promise.resolve({ blockSlotTime: new Date('2026-12-03T10:00:00.000Z') }),
  } as unknown as ConcordiumGRPCClient;
}

function setup(withIssuer = true) {
  const node = new ScriptedNode();
  const rail = new Cis2Rail({
    client: node.client,
    links: explorerLinks(),
    contract: CONTRACT,
    ...(withIssuer ? { account: throwaway(ISSUER) } : {}),
  });
  return { node, rail };
}

/**
 * The sent update: entrypoint, parameter, contract energy and sender. The finalized header holds
 * the total energy: the contract energy plus the base cost of 100 per signature and 60 plus the
 * payload size (one signature here).
 */
function sentUpdate(node: ScriptedNode, i = -1) {
  const t = node.sent.at(i)!;
  const p = t.payload as { receiveName: { toString(): string }; message: Parameter.Type };
  const h = t.header as {
    sender: AccountAddress.Type;
    energyAmount: Energy.Type;
    payloadSize: number;
  };
  return {
    method: p.receiveName.toString(),
    parameter: toHex(Uint8Array.from(Parameter.toBuffer(p.message))),
    energy: h.energyAmount.value - (100n + 60n + BigInt(h.payloadSize)),
    sender: AccountAddress.toBase58(h.sender),
  };
}

describe('Cis2Rail reads', () => {
  it('reads info, balance and list status from the contract views, open to anyone', async () => {
    const { node, rail } = setup(false);
    node.views = {
      // Same bytes as test-vectors.json: infoView, balanceOfResponse12345, listStatusResponse.
      viewInfo:
        '160e5e75cd23f397985ca1c101572c99e959e67a19560812c108a582ffd5543802a08d0601230068747470733a2f2f6578616d706c652e696e76616c69642f6b79616a70792e6a736f6e01' +
        'ab'.repeat(32),
      balanceOf: '0100b960',
      listStatus: '01000100',
    };
    expect(await rail.info()).toEqual({
      tokenId: 'KYAJPY',
      decimals: 2,
      totalSupply: 100_000n,
      governanceAccount: ISSUER,
      allowList: true,
      denyList: true,
      mintable: true,
      burnable: true,
      paused: true,
      metadataUrl: 'https://example.invalid/kyajpy.json',
    });
    expect(await rail.balanceOf(AGENT)).toBe(12_345n);
    expect(await rail.isAllowed(AGENT)).toBe(true);
    node.views.listStatus = '01000001';
    expect(await rail.isDenied(AGENT)).toBe(true);
    expect(node.invocations.map((i) => i.method)).toEqual([
      'kyajpy_cis2.viewInfo',
      'kyajpy_cis2.balanceOf',
      'kyajpy_cis2.listStatus',
      'kyajpy_cis2.listStatus',
    ]);
    expect(node.sent).toHaveLength(0);
  });

  it('a read-only rail refuses every write', async () => {
    const { node, rail } = setup(false);
    await expect(rail.allow(AGENT)).rejects.toThrow(/read-only/);
    await expect(rail.mint(1n)).rejects.toThrow(/read-only/);
    await expect(rail.transfer({ to: AGENT, amount: 1n })).rejects.toThrow(/read-only/);
    expect(node.sent).toHaveLength(0);
  });
});

describe('Cis2Rail writes, signed by the issuer', () => {
  it('dry-runs, sizes the energy from it, and sends the list update as the issuer', async () => {
    const { node, rail } = setup();
    const ref = await rail.allow(AGENT);
    expect(ref).toMatchObject({ outcome: 'success', hash: 'ab'.repeat(32) });
    expect(ref.explorerUrl).toBe(`https://ccdexplorer.io/testnet/transaction/${'ab'.repeat(32)}`);
    const param = toHex(encodeUpdateList('allow', 'add', AGENT));
    expect(node.invocations[0]).toEqual({
      method: 'kyajpy_cis2.updateList',
      invoker: ISSUER,
      parameter: param,
    });
    expect(sentUpdate(node)).toEqual({
      method: 'kyajpy_cis2.updateList',
      parameter: param,
      energy: 1_700n, // 1,000 used in the dry run, plus 20% and 500
      sender: ISSUER,
    });
  });

  it('maps every TokenRail write to its entrypoint', async () => {
    const { node, rail } = setup();
    await rail.disallow(AGENT);
    await rail.deny(AGENT);
    await rail.undeny(AGENT);
    await rail.mint(100_000n);
    await rail.burn(100_000n);
    await rail.setPaused(true);
    expect(
      node.sent.map((_, i) => [sentUpdate(node, i).method, sentUpdate(node, i).parameter]),
    ).toEqual([
      ['kyajpy_cis2.updateList', toHex(encodeUpdateList('allow', 'remove', AGENT))],
      ['kyajpy_cis2.updateList', toHex(encodeUpdateList('deny', 'add', AGENT))],
      ['kyajpy_cis2.updateList', toHex(encodeUpdateList('deny', 'remove', AGENT))],
      ['kyajpy_cis2.mint', 'a08d06'],
      ['kyajpy_cis2.burn', 'a08d06'],
      ['kyajpy_cis2.setPaused', '01'],
    ]);
  });

  it('a treasury transfer carries the memo as CBOR text, as on the PLT', async () => {
    const { node, rail } = setup();
    await rail.transfer({ to: AGENT, amount: 500n, memo: 'load app-06a2bd4fa9a521ed' });
    expect(sentUpdate(node)).toMatchObject({
      method: 'kyajpy_cis2.transfer',
      sender: ISSUER,
      parameter: toHex(
        encodeTransfer({
          from: ISSUER,
          to: AGENT,
          amount: 500n,
          data: memoBytes('load app-06a2bd4fa9a521ed'),
        }),
      ),
    });
    await expect(rail.transfer({ to: AGENT, amount: 1n, memo: 'x'.repeat(300) })).rejects.toThrow(
      /256 bytes/,
    );
    expect(node.sent).toHaveLength(1);
  });
});

describe('rejections stay on record', () => {
  it('sends a transfer the contract will refuse, and reports the reason in the PLT words', async () => {
    const { node } = setup();
    node.rejects.transfer = -6;
    const agent = throwaway(AGENT);
    const ref = await transferCis2(node.client, explorerLinks(), CONTRACT, agent, {
      to: SELLER,
      amount: 500n,
    });
    expect(sentUpdate(node)).toMatchObject({
      method: 'kyajpy_cis2.transfer',
      sender: AGENT,
      energy: 10_000n,
    });
    expect(ref.outcome).toBe('rejected');
    expect(ref.rejectReason).toBe(
      'contract <9000,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"sender in deny list"})',
    );
  });

  it('names every contract error code', () => {
    for (const code of [
      -42000001, -42000002, -42000003, -1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -11,
    ]) {
      expect(nameCis2Error(code)).toBeTruthy();
    }
    expect(nameCis2Error(-5)).toBe('operationNotPermitted {"reason":"token is paused"}');
    expect(nameCis2Error(-12)).toBeUndefined();
  });
});
