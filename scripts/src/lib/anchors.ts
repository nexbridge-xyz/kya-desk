/**
 * Reads a RegisterData anchor back from the chain and decodes it.
 *
 * Head anchors of the Desk's evidence log are 45 bytes: "KYAH", version 1, seq, hash.
 * Verify and Access anchors are CBOR maps: {type: "CCDVRA" (request) or "CCDVAA" (audit),
 * version, hash, public?}. KYA Desk never sets `public`, so the chain holds a type tag, a version
 * and a 32-byte hash, and nothing about the person or company that was checked.
 */
import {
  TransactionHash,
  TransactionKindString,
  TransactionStatusEnum,
  TransactionSummaryType,
  VerificationAuditRecordV1,
  VerificationRequestV1,
  isKnown,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { decodeHeadAnchor } from '@kya-desk/kya-core';
import type { ExplorerLinks } from '@kya-desk/kya-core';

export interface AnchorOnChain {
  tx: string;
  sender: string;
  bytes: number;
  anchor: Record<string, unknown>;
  explorer: string;
}

export function decodeAnchor(bytes: Uint8Array): Record<string, unknown> {
  // The Desk's evidence-log head: "KYAH", version, seq, hash.
  const head = decodeHeadAnchor(bytes);
  if (head) return { type: 'KYAH', ...head };
  for (const decoder of [
    VerificationRequestV1.decodeAnchor,
    VerificationAuditRecordV1.decodeAnchor,
  ]) {
    try {
      const anchor = decoder(bytes);
      return {
        type: anchor.type,
        version: anchor.version,
        hash: Buffer.from(anchor.hash).toString('hex'),
        fields: Object.keys(anchor),
        publicInfo: anchor.public ?? null,
      };
    } catch {
      // try the next format
    }
  }
  return { type: 'not a Verify and Access anchor' };
}

/** The anchor stored by a finalized RegisterData transaction, or why there is none. */
export async function readAnchor(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  hex: string,
): Promise<AnchorOnChain | string> {
  const status = await client.getBlockItemStatus(TransactionHash.fromHexString(hex));
  if (status.status !== TransactionStatusEnum.Finalized) return `${status.status}, not finalized`;
  const summary = status.outcome.summary;
  if (
    !isKnown(summary) ||
    summary.type !== TransactionSummaryType.AccountTransaction ||
    summary.transactionType !== TransactionKindString.RegisterData
  ) {
    return 'not a RegisterData transaction';
  }
  const bytes = Uint8Array.from(Buffer.from(summary.dataRegistered.data, 'hex'));
  return {
    tx: hex,
    sender: summary.sender.address,
    bytes: bytes.length,
    anchor: decodeAnchor(bytes),
    explorer: links.tx(hex),
  };
}
