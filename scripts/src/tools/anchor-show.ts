/**
 * Decodes a RegisterData anchor from its transaction and prints what is stored on chain.
 *
 *   pnpm anchor:show <transaction hash> [...]
 *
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
import { scriptContext } from '../lib/context.js';

function decode(bytes: Uint8Array): Record<string, unknown> {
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

async function main(): Promise<void> {
  const hashes = process.argv.slice(2);
  if (hashes.length === 0) throw new Error('usage: pnpm anchor:show <transaction hash> [...]');
  const { client, links } = scriptContext();
  for (const hex of hashes) {
    const status = await client.getBlockItemStatus(TransactionHash.fromHexString(hex));
    if (status.status !== TransactionStatusEnum.Finalized) {
      console.log(`${hex}: ${status.status}, not finalized`);
      continue;
    }
    const summary = status.outcome.summary;
    if (
      !isKnown(summary) ||
      summary.type !== TransactionSummaryType.AccountTransaction ||
      summary.transactionType !== TransactionKindString.RegisterData
    ) {
      console.log(`${hex}: not a RegisterData transaction`);
      continue;
    }
    const bytes = Uint8Array.from(Buffer.from(summary.dataRegistered.data, 'hex'));
    console.log(
      JSON.stringify(
        {
          tx: hex,
          sender: summary.sender.address,
          bytes: bytes.length,
          anchor: decode(bytes),
          explorer: links.tx(hex),
        },
        null,
        2,
      ),
    );
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
