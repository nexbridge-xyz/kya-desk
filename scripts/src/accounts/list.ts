/**
 * Lists the demo accounts with live balances and explorer links. Reads public data only
 * (evidence/phase0/accounts.json and the chain); never opens a key file.
 */
import { readFileSync } from 'node:fs';
import { AccountAddress, CcdAmount } from '@concordium/web-sdk';
import { createGrpcClient, explorerLinks, loadConfig } from '@kya-desk/kya-core';
import { evidenceDir, loadDotEnv } from '../lib/env.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);
const links = explorerLinks(config.explorer.ccdExplorer);

interface AccountsFile {
  accounts: Array<{ role: string; address: string; creationTx?: string }>;
}

async function main(): Promise<void> {
  const file = JSON.parse(
    readFileSync(evidenceDir('phase0', 'accounts.json'), 'utf8'),
  ) as AccountsFile;
  for (const { role, address } of file.accounts) {
    const info = await client.getAccountInfo(AccountAddress.fromBase58(address));
    const tokens = info.accountTokens
      .map((t) => `${t.id.toString()}=${t.state.balance.value.toString()}`)
      .join(' ');
    console.log(
      `${role.padEnd(8)} ${address}  ${CcdAmount.toCcd(info.accountAmount).toString().padStart(9)} CCD  ${tokens || '-'}  ${links.account(address)}`,
    );
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
