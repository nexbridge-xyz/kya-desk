/**
 * Live check of the SDK 12 transaction path with our own key files, on testnet:
 *
 *   1. RegisterData sent and paid by owner-a (the Desk anchors evidence hashes this way).
 *   2. RegisterData sent by agent-a and sponsored by owner-a: the sponsor pays the fee
 *      (x402 on Concordium relies on sponsored transactions).
 *   3. A 257-byte DataBlob is refused before anything is sent (protocol maximum: 256 bytes).
 *
 * Writes public data only (addresses, hashes, costs) to evidence/phase0/tx-check.json.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DataBlob,
  Transaction,
  TransactionExpiry,
  TransactionHash,
  TransactionSummaryType,
} from '@concordium/web-sdk';
import type { AccountAddress, BlockItemSummaryInBlock, CcdAmount } from '@concordium/web-sdk';
import { createGrpcClient, explorerLinks, loadAccountKey, loadConfig } from '@kya-desk/kya-core';
import type { AccountKey } from '@kya-desk/kya-core';
import { evidenceDir, loadDotEnv } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);
const links = explorerLinks(config.explorer.ccdExplorer);

/** Formats microCCD (the summary's `cost` is a bigint, balances are CcdAmount) as CCD. */
const ccd = (amount: CcdAmount.Type | bigint): string => {
  const micro = typeof amount === 'bigint' ? amount : amount.microCcdAmount;
  return `${micro / 1_000_000n}.${String(micro % 1_000_000n).padStart(6, '0')}`;
};

const blob = (text: string): DataBlob => new DataBlob(new TextEncoder().encode(text).buffer);

async function balance(address: AccountAddress.Type): Promise<CcdAmount.Type> {
  return (await client.getAccountInfo(address)).accountAmount;
}

async function metadata(sender: AccountKey) {
  const { nonce } = await client.getNextAccountNonce(sender.address);
  return { sender: sender.address, nonce, expiry: TransactionExpiry.futureMinutes(5) };
}

function describe(outcome: BlockItemSummaryInBlock) {
  const s = outcome.summary;
  if (!s || s.type !== TransactionSummaryType.AccountTransaction) {
    throw new Error(`unexpected summary type ${s ? s.type : 'unknown'}`);
  }
  return {
    blockHash: outcome.blockHash.toString(),
    transactionType: s.transactionType,
    senderCostCcd: ccd(s.cost),
    sponsorPaid: s.sponsor
      ? { account: s.sponsor.sponsor.address, costCcd: ccd(s.sponsor.cost) }
      : undefined,
  };
}

async function main(): Promise<void> {
  const ownerA = loadAccountKey(keyExportPath('owner-a'));
  const agentA = loadAccountKey(keyExportPath('agent-a'));
  const checkedAt = new Date().toISOString();

  // 3. Local limit first: nothing is sent if the SDK accepts an oversized blob.
  let limit: { bytes: number; refused: boolean; error?: string };
  try {
    new DataBlob(new Uint8Array(257).buffer);
    limit = { bytes: 257, refused: false };
  } catch (err) {
    limit = { bytes: 257, refused: true, error: err instanceof Error ? err.message : String(err) };
  }
  console.log(`DataBlob of 257 bytes refused: ${limit.refused}`);
  new DataBlob(new Uint8Array(256).buffer); // the maximum must still be accepted

  // 1. Plain RegisterData.
  const plainText = 'kya-desk: RegisterData check';
  const plain = Transaction.registerData({ data: blob(plainText) })
    .addMetadata(await metadata(ownerA))
    .build();
  const plainHash = await client.sendTransaction(
    await Transaction.signAndFinalize(plain, ownerA.signer),
  );
  const plainHex = TransactionHash.toHexString(plainHash);
  console.log(`RegisterData sent by owner-a: ${plainHex}`);
  const plainOutcome = describe(await client.waitForTransactionFinalization(plainHash, 120_000));
  console.log(`  finalized, fee paid by owner-a: ${plainOutcome.senderCostCcd} CCD`);

  // 2. Sponsored RegisterData: agent-a sends, owner-a pays.
  const senderBefore = await balance(agentA.address);
  const sponsorBefore = await balance(ownerA.address);
  const sponsoredText = 'kya-desk: sponsored RegisterData check';
  const sponsorable = Transaction.registerData({ data: blob(sponsoredText) })
    .addMetadata(await metadata(agentA))
    .addSponsor(ownerA.address)
    .build();
  const sponsored = await Transaction.sponsor(sponsorable, ownerA.signer);
  const sponsoredHash = await client.sendTransaction(
    await Transaction.signAndFinalize(sponsored, agentA.signer),
  );
  const sponsoredHex = TransactionHash.toHexString(sponsoredHash);
  console.log(`Sponsored RegisterData sent by agent-a, sponsor owner-a: ${sponsoredHex}`);
  const sponsoredOutcome = describe(
    await client.waitForTransactionFinalization(sponsoredHash, 120_000),
  );
  const senderAfter = await balance(agentA.address);
  const sponsorAfter = await balance(ownerA.address);
  console.log(
    `  finalized; sender cost ${sponsoredOutcome.senderCostCcd} CCD, sponsor cost ${sponsoredOutcome.sponsorPaid?.costCcd ?? 'none'} CCD`,
  );
  console.log(
    `  agent-a balance ${ccd(senderBefore)} -> ${ccd(senderAfter)}; owner-a ${ccd(sponsorBefore)} -> ${ccd(sponsorAfter)}`,
  );

  const result = {
    network: config.network,
    checkedAt,
    sdk: '@concordium/web-sdk 12.1.0',
    dataBlobLimit: limit,
    registerData: {
      sender: ownerA.address.address,
      data: plainText,
      txHash: plainHex,
      explorer: links.tx(plainHex),
      ...plainOutcome,
    },
    sponsoredRegisterData: {
      sender: agentA.address.address,
      sponsor: ownerA.address.address,
      data: sponsoredText,
      txHash: sponsoredHex,
      explorer: links.tx(sponsoredHex),
      ...sponsoredOutcome,
      senderBalanceCcd: { before: ccd(senderBefore), after: ccd(senderAfter) },
      sponsorBalanceCcd: { before: ccd(sponsorBefore), after: ccd(sponsorAfter) },
    },
  };
  const file = join(evidenceDir('phase0'), 'tx-check.json');
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`\nwrote ${file}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
