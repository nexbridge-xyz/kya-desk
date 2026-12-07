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

/** readAnchor's answer for a transaction that is not RegisterData (an allow-list entry, a load). */
export const NOT_REGISTER_DATA = 'not a RegisterData transaction';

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
    return NOT_REGISTER_DATA;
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

/**
 * Of the reads of a decision's transactions, the anchors: only RegisterData transactions count.
 * The others (the allow-list entry and the first load) are left out, and a read that found no
 * anchor for another reason (not finalized) is listed with that reason.
 */
export function anchorsOf(reads: ReadonlyArray<{ tx: string; read: AnchorOnChain | string }>): {
  anchors: AnchorOnChain[];
  unread: Array<{ tx: string; why: string }>;
} {
  const anchors: AnchorOnChain[] = [];
  const unread: Array<{ tx: string; why: string }> = [];
  for (const { tx, read } of reads) {
    if (typeof read !== 'string') anchors.push(read);
    else if (read !== NOT_REGISTER_DATA) unread.push({ tx, why: read });
  }
  return { anchors, unread };
}
