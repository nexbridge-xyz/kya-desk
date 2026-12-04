/**
 * On-chain anchors: a RegisterData transaction that stores a few bytes (at most 256) in a block.
 * KYA Desk anchors hashes only (Verify and Access request and audit anchors, the evidence log
 * head), never personal data. The `desk-ops` account sends them; the governance key never does.
 */
import { DataBlob, Transaction, TransactionExpiry } from '@concordium/web-sdk';
import type { AccountAddress, AccountSigner, ConcordiumGRPCClient } from '@concordium/web-sdk';
import type { ExplorerLinks } from './explorer.js';
import { signSendWait } from './submit.js';
import type { SubmitResult } from './submit.js';

export const REGISTER_DATA_MAX_BYTES = 256;

/** The account that pays for anchors: an address and a signer, nothing else. */
export interface AnchorAccount {
  address: AccountAddress.Type;
  signer: AccountSigner;
}

export async function registerData(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  account: AnchorAccount,
  data: Uint8Array,
): Promise<SubmitResult> {
  if (data.byteLength === 0 || data.byteLength > REGISTER_DATA_MAX_BYTES) {
    throw new Error(
      `RegisterData takes 1 to ${REGISTER_DATA_MAX_BYTES} bytes, got ${data.byteLength}`,
    );
  }
  const blob = new DataBlob(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
  );
  const { nonce } = await client.getNextAccountNonce(account.address);
  const tx = Transaction.registerData({ data: blob })
    .addMetadata({ sender: account.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
    .build();
  const result = await signSendWait(client, tx, account.signer, links);
  if (result.ref.outcome !== 'success') {
    throw new Error(
      `anchor transaction ${result.ref.hash} was rejected: ${result.ref.rejectReason}`,
    );
  }
  return result;
}

/**
 * The evidence log's head as an anchor: "KYAH", a version byte (1), the head entry's seq
 * (u64, big-endian) and its hash (32 bytes): 45 bytes, nothing else.
 */
export const HEAD_ANCHOR_MAGIC = 'KYAH';

export function encodeHeadAnchor(seq: number, hash: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('the head hash is 32 bytes, lowercase hex');
  if (!Number.isSafeInteger(seq) || seq < 0) throw new Error(`bad seq ${seq}`);
  const out = new Uint8Array(45);
  out.set(new TextEncoder().encode(HEAD_ANCHOR_MAGIC), 0);
  out[4] = 1;
  new DataView(out.buffer).setBigUint64(5, BigInt(seq));
  for (let i = 0; i < 32; i++) out[13 + i] = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The head an anchor names, or undefined when the bytes are not a head anchor. */
export function decodeHeadAnchor(
  bytes: Uint8Array,
): { version: 1; seq: number; hash: string } | undefined {
  if (bytes.byteLength !== 45) return undefined;
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== HEAD_ANCHOR_MAGIC || bytes[4] !== 1) {
    return undefined;
  }
  const seq = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(5));
  const hash = [...bytes.subarray(13)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { version: 1, seq, hash };
}
