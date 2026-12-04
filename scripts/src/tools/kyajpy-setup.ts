/**
 * The issuer's first steps on KYAJPY, before the Desk loads anything (runbook steps 1 to 3):
 *
 *   1. read the token: decimals, allow list and deny list on, governance account = the issuer;
 *   2. read the treasury (the governance account's balance) and the total supply; if the initial
 *      supply has not been minted, mint the rest to the treasury;
 *   3. the issuer adds its own account to the allow list (transfers check the lists; minting
 *      does not).
 *
 * Dry run by default: it reads and prints the plan. --execute sends steps 2 and 3, signed by the
 * issuer key (governance only). Writes evidence/kyajpy-setup.json (KYAJPY only) either way.
 *
 *   pnpm kyajpy:setup [--token KYAJPY] [--supply 10000000] [--execute]
 *
 * A read against another PLT (--token EUDemo) checks the reads; its governance account is not
 * ours, so it stops at step 1, as it must.
 */
import { writeFileSync } from 'node:fs';
import { PltRail, loadAccountKey, parseAmount, toDecimalString } from '@kya-desk/kya-core';
import type { TxRef } from '@kya-desk/kya-core';
import { scriptContext } from '../lib/context.js';
import { evidenceDir } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const { config, client, links, publicLimiter } = scriptContext();
  const tokenId = arg('token') ?? config.token.id;
  const execute = process.argv.includes('--execute');
  const decimals = config.token.decimals;
  const supply = parseAmount(arg('supply') ?? '10000000', decimals);
  const issuer = config.token.governanceAccount;
  const read = new PltRail({ client, links, tokenId });
  const out: Record<string, unknown> = {
    tokenId,
    network: config.network,
    mode: execute ? 'execute' : 'dry run',
    at: new Date().toISOString(),
  };
  // Only the real token's run is evidence; a read against another PLT is printed only.
  const save = () =>
    tokenId === config.token.id &&
    writeFileSync(
      evidenceDir('kyajpy-setup.json'),
      `${JSON.stringify(out, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`,
    );

  // 1. The token as the chain has it.
  const info = await publicLimiter
    .schedule(() => read.info())
    .catch((e: unknown) => {
      throw new Error(
        `STOP: ${tokenId} cannot be read on chain: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
  const problems = [
    info.decimals !== decimals && `decimals ${info.decimals}, expected ${decimals}`,
    !info.allowList && 'the allow list is off',
    !info.denyList && 'the deny list is off',
    !info.mintable && 'not mintable',
    info.paused && 'paused',
    info.governanceAccount !== issuer &&
      `governance account ${info.governanceAccount}, expected the issuer ${issuer}`,
  ].filter((p): p is string => typeof p === 'string');
  out.token = { ...info, totalSupply: toDecimalString(info.totalSupply, info.decimals) };
  out.problems = problems;
  console.log(`1. ${tokenId}: ${JSON.stringify(out.token)}`);
  if (problems.length) {
    console.log(`STOP: ${problems.join('; ')}`);
    save();
    process.exitCode = 1;
    return;
  }

  // 2. Treasury and supply.
  const treasury = await publicLimiter.schedule(() => read.balanceOf(issuer));
  const toMint = info.totalSupply < supply ? supply - info.totalSupply : 0n;
  out.treasury = toDecimalString(treasury, decimals);
  out.toMint = toDecimalString(toMint, decimals);
  console.log(
    `2. treasury ${toDecimalString(treasury, decimals)}, total supply ${toDecimalString(info.totalSupply, decimals)}; ` +
      (toMint > 0n ? `mint ${toDecimalString(toMint, decimals)}` : 'nothing to mint'),
  );

  // 3. The issuer on its own allow list.
  const [allowed, denied] = await Promise.all([
    publicLimiter.schedule(() => read.isAllowed(issuer)),
    publicLimiter.schedule(() => read.isDenied(issuer)),
  ]);
  out.issuerAllowed = allowed;
  out.issuerDenied = denied;
  console.log(`3. issuer on the allow list: ${allowed}; on the deny list: ${denied}`);
  if (denied) {
    console.log('STOP: the issuer is on its own deny list');
    save();
    process.exitCode = 1;
    return;
  }

  if (!execute) {
    console.log('Dry run: nothing sent. Add --execute to mint and allow-list.');
    save();
    return;
  }
  const key = loadAccountKey(keyExportPath('issuer'));
  if (key.address.address !== issuer) {
    throw new Error('the issuer key is not the governance account');
  }
  const rail = new PltRail({ client, links, tokenId, account: key });
  const txs: Record<string, TxRef> = {};
  if (toMint > 0n) txs.mint = await rail.mint(toMint);
  if (!allowed) txs.allowIssuer = await rail.allow(issuer);
  out.txs = txs;
  for (const [k, t] of Object.entries(txs)) console.log(`${k}: ${t.outcome} ${t.explorerUrl}`);
  out.after = {
    treasury: toDecimalString(await publicLimiter.schedule(() => read.balanceOf(issuer)), decimals),
    issuerAllowed: await publicLimiter.schedule(() => read.isAllowed(issuer)),
  };
  console.log(`after: ${JSON.stringify(out.after)}`);
  save();
  if (Object.values(txs).some((t) => t.outcome !== 'success')) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
