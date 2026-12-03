/**
 * Read-only check of PltRail against a PLT that already exists on testnet (EUDemo by default),
 * so the PLT read path is tested before KYAJPY is issued. No keys are loaded.
 *
 *   pnpm plt:read [tokenId]
 *
 * Writes evidence/phase1/plt-read.json.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { PltRail, toDecimalString } from '@kya-desk/kya-core';
import { scriptContext } from '../lib/context.js';
import { evidenceDir } from '../lib/env.js';

async function main(): Promise<void> {
  const tokenId = process.argv[2] ?? 'EUDemo';
  const { client, links } = scriptContext();
  const rail = new PltRail({ client, links, tokenId });
  const info = await rail.info();
  const probe = info.governanceAccount;
  const [balance, allowed, denied] = await Promise.all([
    rail.balanceOf(probe),
    rail.isAllowed(probe),
    rail.isDenied(probe),
  ]);
  const result = {
    tokenId,
    readAt: new Date().toISOString(),
    info: {
      ...info,
      totalSupply: toDecimalString(info.totalSupply, info.decimals),
    },
    governanceAccount: {
      address: probe,
      balance: toDecimalString(balance, info.decimals),
      allowList: allowed,
      denyList: denied,
    },
  };
  console.log(JSON.stringify(result, null, 2));
  const file = evidenceDir('phase1', 'plt-read.json');
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  console.log(`wrote ${path.relative(process.cwd(), file)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
