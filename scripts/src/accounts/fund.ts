/**
 * Requests the testnet CCD drop for every demo account that has not had one, waits for
 * finalization and prints balances. The wallet proxy issues one drop per account
 * (PUT /v0/testnetGTUDrop/{address}, see Concordium/concordium-wallet-proxy README).
 * Reads only public addresses from the key exports; never prints a key.
 */
import { existsSync } from 'node:fs';
import { AccountAddress, CcdAmount, TransactionHash } from '@concordium/web-sdk';
import type { WalletExportFormat } from '@concordium/web-sdk';
import { createGrpcClient, loadConfig } from '@kya-desk/kya-core';
import { loadDotEnv, politePause } from '../lib/env.js';
import { keyExportPath, readSecretJson } from '../lib/keystore.js';
import { ALL_ROLES } from './roles.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);

async function main(): Promise<void> {
  const rows: string[] = [];
  for (const role of ALL_ROLES) {
    const file = keyExportPath(role);
    if (!existsSync(file)) {
      rows.push(`${role.padEnd(9)} (no key export yet; run pnpm accounts:create)`);
      continue;
    }
    const address = readSecretJson<WalletExportFormat>(file).value.address;
    const before = (await client.getAccountInfo(AccountAddress.fromBase58(address))).accountAmount;
    let note = 'already funded';
    if (before.microCcdAmount === 0n) {
      await politePause();
      const res = await fetch(`${config.walletProxyUrl}/v0/testnetGTUDrop/${address}`, {
        method: 'PUT',
      });
      if (!res.ok) throw new Error(`[${role}] faucet: HTTP ${res.status} ${await res.text()}`);
      const { submissionId } = (await res.json()) as { submissionId: string };
      console.log(`[${role}] faucet drop submitted: ${submissionId}`);
      const outcome = await client.waitForTransactionFinalization(
        TransactionHash.fromHexString(submissionId),
        180_000,
      );
      note = `drop tx ${submissionId} in block ${outcome.blockHash.toString()}`;
    }
    const after = (await client.getAccountInfo(AccountAddress.fromBase58(address))).accountAmount;
    rows.push(
      `${role.padEnd(9)} ${address}  ${CcdAmount.toCcd(after).toString().padStart(8)} CCD  ${note}`,
    );
  }
  console.log('\n' + rows.join('\n'));
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
