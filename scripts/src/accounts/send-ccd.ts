/**
 * Sends test CCD from an owner account to one of its own agent wallets, so the agent can pay its
 * own fees (for example the drill's attacker transfers). Testnet only; owner to agent of the same
 * identity only; at most 100 CCD.
 *
 *   pnpm accounts:send-ccd --from owner-b --to agent-e --ccd 30             # shows what it would send
 *   pnpm accounts:send-ccd --from owner-b --to agent-e --ccd 30 --confirm   # sends it
 *
 * Prints addresses and the transaction hash only, never a key.
 */
import { AccountAddress, CcdAmount, Transaction, TransactionExpiry } from '@concordium/web-sdk';
import {
  TESTNET_ACCOUNTS,
  createGrpcClient,
  explorerLinks,
  loadAccountKey,
  loadConfig,
  signSendWait,
} from '@kya-desk/kya-core';
import { loadDotEnv } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';
import { IDENTITIES } from './roles.js';
import { parseSendCcdArgs } from './send-ccd-args.js';

loadDotEnv();

async function main(): Promise<void> {
  const args = parseSendCcdArgs(process.argv.slice(2), IDENTITIES);
  const config = loadConfig();
  if (config.network !== 'testnet') throw new Error('testnet only');
  const client = createGrpcClient(config.grpc);
  const links = explorerLinks(config.explorer.ccdExplorer);
  const to = AccountAddress.fromBase58(TESTNET_ACCOUNTS[args.to]);
  const from = AccountAddress.fromBase58(TESTNET_ACCOUNTS[args.from]);
  const balance = async (a: AccountAddress.Type) =>
    CcdAmount.toCcd((await client.getAccountInfo(a)).accountAmount).toString();
  console.log(`${args.from} ${from.address}: ${await balance(from)} CCD`);
  console.log(`${args.to} ${to.address}: ${await balance(to)} CCD`);
  if (!args.confirm) {
    console.log(`Would send ${args.ccd} CCD from ${args.from} to ${args.to}. Add --confirm.`);
    return;
  }
  const key = loadAccountKey(keyExportPath(args.from));
  if (key.address.address !== from.address)
    throw new Error(`${args.from}'s key is for another account`);
  const { nonce } = await client.getNextAccountNonce(from);
  const tx = Transaction.transfer({ toAddress: to, amount: CcdAmount.fromCcd(args.ccd) })
    .addMetadata({ sender: from, nonce, expiry: TransactionExpiry.futureMinutes(5) })
    .build();
  const { ref } = await signSendWait(client, tx, key.signer, links);
  console.log(`${ref.outcome}: ${ref.explorerUrl}`);
  console.log(`${args.to} now holds ${await balance(to)} CCD`);
  if (ref.outcome !== 'success') process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
