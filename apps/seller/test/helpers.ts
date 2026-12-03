/**
 * Test helpers: signed transactions built offline with a throwaway key (no network, no real key),
 * in the JSON form the official `@x402/concordium` client sends.
 */
import { randomBytes } from 'node:crypto';
import {
  AccountAddress,
  Cbor,
  CborAccountAddress,
  CborMemo,
  CcdAmount,
  DataBlob,
  SequenceNumber,
  TokenAmount,
  TokenId,
  TokenOperationType,
  TransactionExpiry,
  buildBasicAccountSigner,
  cborEncode,
} from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';

export const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const AGENT_A = '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63';
export const AGENT_B = '3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp';
export const SELLER = '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2';
export const DESK_OPS = '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o';

const throwawaySigner = buildBasicAccountSigner(randomBytes(32).toString('hex'));

/** Same bigint handling as the official client's toJsonSafe. */
function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value > BigInt(Number.MAX_SAFE_INTEGER) ? value.toString() : Number(value);
  }
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSafe(v)]));
  }
  return value;
}

interface Common {
  sender?: string;
  to?: string;
  memo?: string;
}

const meta = (sender: string) => ({
  sender: AccountAddress.fromBase58(sender),
  nonce: SequenceNumber.create(2),
  expiry: TransactionExpiry.fromEpochSeconds(Math.floor(Date.now() / 1000) + 100),
});

export async function signedCcdTransfer(
  o: Common & { amount?: bigint } = {},
): Promise<{ signedTransaction: unknown }> {
  const to = AccountAddress.fromBase58(o.to ?? SELLER);
  const amount = CcdAmount.fromMicroCcd(o.amount ?? 50_000n);
  const sponsor = AccountAddress.fromBase58(DESK_OPS);
  const metadata = meta(o.sender ?? AGENT_A);
  if (o.memo === undefined) {
    const tx = Transaction.transfer({ toAddress: to, amount })
      .addMetadata(metadata)
      .addSponsor(sponsor)
      .build();
    return {
      signedTransaction: toJsonSafe(
        Transaction.toJSON(await Transaction.sign(tx, throwawaySigner)),
      ),
    };
  }
  const memo = new DataBlob(Uint8Array.from(cborEncode(o.memo)).buffer);
  const tx = Transaction.transfer({ toAddress: to, amount }, memo)
    .addMetadata(metadata)
    .addSponsor(sponsor)
    .build();
  return {
    signedTransaction: toJsonSafe(Transaction.toJSON(await Transaction.sign(tx, throwawaySigner))),
  };
}

export async function signedPltTransfer(
  o: Common & { amount?: bigint; operations?: number } = {},
): Promise<{ signedTransaction: unknown }> {
  const op = {
    [TokenOperationType.Transfer]: {
      amount: TokenAmount.create(o.amount ?? 500n, 2),
      recipient: CborAccountAddress.fromAccountAddress(AccountAddress.fromBase58(o.to ?? SELLER)),
      ...(o.memo === undefined ? {} : { memo: CborMemo.fromString(o.memo) }),
    },
  };
  const ops = Array.from({ length: o.operations ?? 1 }, () => op);
  const tx = Transaction.tokenUpdate({
    tokenId: TokenId.fromString('KYAJPY'),
    operations: Cbor.encode(ops),
  })
    .addMetadata(meta(o.sender ?? AGENT_A))
    .addSponsor(AccountAddress.fromBase58(DESK_OPS))
    .build();
  return {
    signedTransaction: toJsonSafe(Transaction.toJSON(await Transaction.sign(tx, throwawaySigner))),
  };
}
