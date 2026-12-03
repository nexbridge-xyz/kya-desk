import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AccountAddress,
  Cbor,
  CborMemo,
  SequenceNumber,
  buildBasicAccountSigner,
  cborDecode,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { AGENT_WALLET, SELLER_ACCOUNT } from '../src/config.js';
import { ExactConcordiumMemoScheme } from '../src/scheme.js';
import { DESK_OPS, offer } from './fakes.js';

/** Only the two node calls the scheme makes. */
const node = {
  getNextAccountNonce: () => Promise.resolve({ nonce: SequenceNumber.create(7), allFinal: true }),
  getTokenInfo: () => Promise.resolve({ state: { decimals: 2 } }),
} as unknown as ConcordiumGRPCClient;

const scheme = new ExactConcordiumMemoScheme(
  {
    address: AccountAddress.fromBase58(AGENT_WALLET),
    signer: buildBasicAccountSigner(randomBytes(32).toString('hex')),
  },
  node,
);

interface SignedJson {
  version: number;
  header: { sender: string; nonce: number; expiry: number; sponsor: { account: string } };
  payload: {
    type: string;
    toAddress?: string;
    amount?: string;
    memo?: string;
    tokenId?: string;
    operations?: string;
  };
  signatures: { sender: Record<string, Record<string, string>> };
}

const signedOf = (r: { payload: unknown }) =>
  (r.payload as { signedTransaction: SignedJson }).signedTransaction;

describe('exact client with memo', () => {
  it('builds a sponsored CCD transferWithMemo that carries the nonce, signed by the sender only', async () => {
    const o = offer();
    const before = Math.floor(Date.now() / 1000);
    const tx = signedOf(await scheme.createPaymentPayload(2, o));
    expect(tx.version).toBe(1);
    expect(tx.header).toMatchObject({
      sender: AGENT_WALLET,
      nonce: 7,
      sponsor: { account: DESK_OPS },
    });
    expect(tx.header.expiry).toBeGreaterThanOrEqual(before + 115);
    expect(tx.header.expiry).toBeLessThanOrEqual(before + 116);
    expect(tx.payload).toMatchObject({
      type: 'transferWithMemo',
      toAddress: SELLER_ACCOUNT,
      amount: '50000',
    });
    // DataBlob JSON: a 2-byte length, then the CBOR text of the nonce.
    const memo = Buffer.from(tx.payload.memo!, 'hex');
    expect(memo.readUInt16BE(0)).toBe(memo.length - 2);
    expect(cborDecode(memo.subarray(2))).toBe(o.extra.nonce);
    expect(Object.keys(tx.signatures.sender)).toEqual(['0']);
    expect((tx.signatures as { sponsor?: unknown }).sponsor).toBeUndefined();
  });

  it('builds a KYAJPY transfer with the nonce as CborMemo, decimals from the chain', async () => {
    const o = offer({ asset: 'KYAJPY', amount: '500' });
    const tx = signedOf(await scheme.createPaymentPayload(2, o));
    expect(tx.payload).toMatchObject({ type: 'tokenUpdate', tokenId: 'KYAJPY' });
    const ops = Cbor.decode(Cbor.fromJSON(tx.payload.operations!), 'TokenOperation[]') as Array<{
      transfer: { memo: CborMemo.Type; amount: { value: bigint; decimals: number } };
    }>;
    expect(ops).toHaveLength(1);
    expect(CborMemo.parse(ops[0]!.transfer.memo)).toBe(o.extra.nonce);
    expect(ops[0]!.transfer.amount.value).toBe(500n);
    expect(ops[0]!.transfer.amount.decimals).toBe(2);
  });

  it('refuses to sign without a nonce or a fee payer', async () => {
    const o = offer();
    await expect(
      scheme.createPaymentPayload(2, { ...o, extra: { feePayer: DESK_OPS } }),
    ).rejects.toThrow(/nonce/);
    await expect(
      scheme.createPaymentPayload(2, { ...o, extra: { nonce: o.extra.nonce } }),
    ).rejects.toThrow(/feePayer/);
  });
});
