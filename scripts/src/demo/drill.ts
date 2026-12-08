/**
 * The freeze drill on testnet, against the running Desk on a chain rail (runbook step 14).
 *
 *   pnpm demo:drill --agent <number>             # preflight only: reads, sends nothing
 *   pnpm demo:drill --agent <number> --confirm   # runs it; the revocation cannot be undone
 *
 * Options (scripts/src/lib/drill-target.ts): --wallet-key and --owner-key name the key file
 * roles of an agent the script does not know (#1679, #1697 and #1751 it knows); --payer names
 * the listed agent of step 6 (default #1679). #1751 was revoked in the 2026-12-05 drill.
 *
 * 1. leak: the attacker reads the drill agent's wallet key file (the key "leaks");
 * 2. the attacker pays the seller ¥100 with it, straight through the SDK: goes through;
 * 3. the owner revokes the agent in the CIS-8004 registry;
 * 4. the Desk's watcher sees the revocation and puts the wallet on the deny list (this script only
 *    waits for the Desk's freeze entry; it never freezes anything itself);
 * 5. the attacker repeats the same transfer: rejected by the token (the chain for the PLT, or the
 *    CIS-2 contract's own list check);
 * 6. the payer, listed and not frozen, pays desk-ops, which is on no allow list: rejected.
 * Freeze time = block time of the freeze minus block time of the revocation, both on chain.
 * The record goes to evidence/drill-<startedAt>.json after every step (the page follows it); the
 * Desk anchors its log's head after the drill ends.
 */
import { AccountAddress, Energy, convertEnergyToMicroCcd } from '@concordium/web-sdk';
import {
  DrillRecorder,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  loadAccountKey,
  toDecimalString,
  yen,
} from '@kya-desk/kya-core';
import type { RailToken, TxRef } from '@kya-desk/kya-core';
import { scriptContext } from '../lib/context.js';
import { runDrill } from '../lib/drill-run.js';
import {
  ccdProblems,
  drillFeeNeeds,
  feeLine,
  keyProblems,
  parseDrillArgs,
  registryProblems,
} from '../lib/drill-target.js';
import { keyExportPath } from '../lib/keystore.js';
import { isChainToken, payer, readRail, tokenLabel } from '../lib/token-rail.js';

const DESK = `http://127.0.0.1:${process.env.KYA_DESK_PORT ?? 8410}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get<T>(route: string): Promise<T> {
  const res = await fetch(`${DESK}${route}`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`GET ${route}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const args = parseDrillArgs(process.argv.slice(2));
  const { config, client, links, reader, writer, publicLimiter } = scriptContext();
  const target = args.target;
  const seller = TESTNET_AGENTS.seller.wallet;
  const [targetEntry, payerEntry] = [
    await publicLimiter.schedule(() => reader.agentOf(target.agentId)),
    await publicLimiter.schedule(() => reader.agentOf(args.payer.agentId)),
  ];
  const unlisted = TESTNET_ACCOUNTS['desk-ops'];
  const decimals = config.token.decimals;

  // Preflight: the Desk, its rail and token, the listings and the balances.
  const status = await get<{ rail: string; token?: RailToken }>('/kya/status');
  const token = status.token;
  const problems: string[] = [];
  if (!isChainToken(token) || token.rail !== status.rail) {
    problems.push(`the Desk runs ${status.rail}; the drill runs on a chain rail (plt or cis2)`);
  }
  const listed = async (agentId: string) =>
    (
      await get<{ agents: Array<{ agentId: string; status: string; tier: number }> }>('/kya/agents')
    ).agents.find((a) => a.agentId === agentId);
  problems.push(
    ...registryProblems(target, targetEntry),
    ...registryProblems(args.payer, payerEntry),
  );
  if ((await listed(target.agentId))?.status !== 'active') {
    problems.push(`#${target.number} is not an active listing`);
  }
  if ((await listed(args.payer.agentId))?.status !== 'active') {
    problems.push(`#${args.payer.number} (the listed payer of step 6) is not active`);
  }
  const wallet = targetEntry?.agentWallet;
  const payerWallet = payerEntry?.agentWallet;
  if (problems.length || !isChainToken(token) || !targetEntry || !wallet || !payerWallet) {
    for (const p of problems) console.log(`STOP: ${p}`);
    process.exitCode = 1;
    return;
  }
  const read = readRail(token, client, links);
  const pay = await publicLimiter.schedule(() => payer(token, client, links));
  const balance = await publicLimiter.schedule(() => read.balanceOf(wallet));
  const payerBalance = await publicLimiter.schedule(() => read.balanceOf(payerWallet));
  const checks = {
    drillBalance: balance >= yen(100),
    sellerAllowed: await publicLimiter.schedule(() => read.isAllowed(seller)),
    payerBalance: payerBalance >= yen(1),
    unlistedIsUnlisted: !(await publicLimiter.schedule(() => read.isAllowed(unlisted))),
    drillNotDenied: !(await publicLimiter.schedule(() => read.isDenied(wallet))),
  };
  console.log(
    `preflight (${tokenLabel(token)}): #${target.number} balance ${toDecimalString(balance, decimals)}, ${JSON.stringify(checks)}`,
  );
  // The node wants the fee for a transaction's whole energy allowance up front, at today's rate.
  const ccd = async (address: string) =>
    (await publicLimiter.schedule(() => client.getAccountInfo(AccountAddress.fromBase58(address))))
      .accountAvailableBalance.microCcdAmount;
  const available = {
    wallet: await ccd(wallet),
    owner: await ccd(targetEntry.ownerAccount),
    payer: await ccd(payerWallet),
  };
  const params = await publicLimiter.schedule(() => client.getBlockChainParameters());
  const need = drillFeeNeeds(
    (nrg) => convertEnergyToMicroCcd(Energy.create(nrg), params).microCcdAmount,
  );
  console.log(feeLine(available, need));
  const feeProblems = ccdProblems(available, need);
  for (const p of feeProblems) console.log(`STOP: ${p}`);
  if (Object.values(checks).some((ok) => !ok) || feeProblems.length) {
    console.log('STOP: preflight failed');
    process.exitCode = 1;
    return;
  }
  if (!args.confirm) {
    console.log(
      'Preflight only. Add --confirm to run the drill (the revocation cannot be undone).',
    );
    return;
  }

  // 1. The leak: the attacker holds the drill agent's wallet key.
  const leaked = loadAccountKey(keyExportPath(target.walletKey));
  const owner = loadAccountKey(keyExportPath(target.ownerKey));
  const payerKey = loadAccountKey(keyExportPath(args.payer.walletKey));
  const mismatch = keyProblems(target, targetEntry, {
    wallet: AccountAddress.toBase58(leaked.address),
    owner: AccountAddress.toBase58(owner.address),
  });
  if (AccountAddress.toBase58(payerKey.address) !== payerWallet) {
    mismatch.push(`${args.payer.walletKey} is not #${args.payer.number}'s registered wallet`);
  }
  if (mismatch.length) {
    for (const p of mismatch) console.log(`STOP: ${p}`);
    process.exitCode = 1;
    return;
  }
  const before = (await get<{ entries: Array<{ seq: number }> }>('/kya/evidence')).entries.length;

  const rec = new DrillRecorder({
    network: config.network,
    rail: token.rail,
    agentId: target.agentId,
    agentWallet: wallet,
  });
  console.log(`drill record: ${rec.file}`);
  const record = await runDrill(
    rec,
    {
      attackerPays: () => pay(leaked, { to: seller, amount: yen(100), memo: 'drill' }),
      ownerRevokes: () => writer.revoke(owner, target.agentId, 'drill: the agent key leaked'),
      waitForFreeze: async () => {
        for (let i = 0; i < 120; i++) {
          const ev = await get<{
            entries: Array<{ seq: number; kind: string; payload: { tx?: TxRef } }>;
          }>(`/kya/evidence?agentId=${target.agentId}`);
          const freeze = ev.entries.find((e) => e.kind === 'freeze' && e.seq >= before);
          if (freeze) {
            if (!freeze.payload.tx) throw new Error('the freeze entry has no transaction');
            return freeze.payload.tx;
          }
          await sleep(1_000);
        }
        throw new Error('no freeze entry from the Desk within 120 s');
      },
      listedPaysUnlisted: () => pay(payerKey, { to: unlisted, amount: yen(1), memo: 'drill' }),
    },
    `The attacker script read ${target.walletKey}'s key file and signs with it directly through the SDK.`,
  );
  for (const s of record.steps) {
    console.log(`${s.passed ? 'PASS' : 'FAIL'} ${s.id}: ${s.tx?.explorerUrl ?? s.note ?? ''}`);
  }
  if (record.freezeLatencyMs !== undefined)
    console.log(`freeze time: ${record.freezeLatencyMs} ms`);
  console.log(`drill ${record.status}`);

  // The Desk anchors its head after the drill (checked every minute).
  for (let i = 0; i < 36; i++) {
    const a = await get<{ headAnchored: boolean; lastAnchor: { payload: { tx: TxRef } } | null }>(
      '/kya/anchor',
    );
    if (a.headAnchored && a.lastAnchor) {
      console.log(`head anchored: ${a.lastAnchor.payload.tx.explorerUrl}`);
      break;
    }
    await sleep(5_000);
  }
  if (record.status !== 'complete') process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
