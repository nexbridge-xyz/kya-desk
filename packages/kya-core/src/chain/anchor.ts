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
