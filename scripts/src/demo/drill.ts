/**
 * The freeze drill on testnet, against the running Desk on a chain rail (runbook step 14).
 *
 *   pnpm demo:drill             # preflight only: reads, sends nothing
 *   pnpm demo:drill --confirm   # runs the drill; the revocation of #1751 cannot be undone
 *
 * 1. leak: the attacker reads agent-b's key file (the key "leaks");
 * 2. the attacker pays the seller ¥100 with it, straight through the SDK: goes through;
 * 3. owner-b revokes #1751 in the CIS-8004 registry;
 * 4. the Desk's watcher sees the revocation and puts agent-b on the deny list (this script only
 *    waits for the Desk's freeze entry; it never freezes anything itself);
 * 5. the attacker repeats the same transfer: rejected by the chain;
 * 6. agent-a, listed and not frozen, pays desk-ops, which is on no allow list: rejected.
 * Freeze time = block time of the freeze minus block time of the revocation, both on chain.
 * The record goes to evidence/drill-<startedAt>.json after every step (the page follows it); the
 * Desk anchors its log's head after the drill ends.
 */
import { Token, TokenId } from '@concordium/web-sdk';
import {
  DrillRecorder,
  PltRail,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  loadAccountKey,
  toDecimalString,
  transferPlt,
  yen,
} from '@kya-desk/kya-core';
import type { TxRef } from '@kya-desk/kya-core';
import { scriptContext } from '../lib/context.js';
import { runDrill } from '../lib/drill-run.js';
import { keyExportPath } from '../lib/keystore.js';

const DESK = `http://127.0.0.1:${process.env.KYA_DESK_PORT ?? 8410}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get<T>(route: string): Promise<T> {
  const res = await fetch(`${DESK}${route}`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`GET ${route}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const { config, client, links, writer, publicLimiter } = scriptContext();
  const drill = TESTNET_AGENTS.drill;
  const seller = TESTNET_AGENTS.seller.wallet;
  const buyer = TESTNET_AGENTS.buyer.wallet;
  const unlisted = TESTNET_ACCOUNTS['desk-ops'];
  const decimals = config.token.decimals;

  // Preflight: the Desk, its rail and token, the listings and the balances.
  const status = await get<{ rail: string; token?: { rail: string; tokenId?: string } }>(
    '/kya/status',
  );
  const problems: string[] = [];
  if (status.rail !== 'plt' || status.token?.rail !== 'plt') {
    problems.push(`the Desk runs ${status.rail}; the drill runs on the plt rail`);
  }
  const listed = async (agentId: string) =>
    (
      await get<{ agents: Array<{ agentId: string; status: string; tier: number }> }>('/kya/agents')
    ).agents.find((a) => a.agentId === agentId);
  const drillListing = await listed(drill.agentId);
  if (drillListing?.status !== 'active') problems.push(`#${drill.number} is not an active listing`);
  if ((await listed(TESTNET_AGENTS.buyer.agentId))?.status !== 'active') {
    problems.push(`#${TESTNET_AGENTS.buyer.number} (the listed payer of step 6) is not active`);
  }
  if (problems.length) {
    for (const p of problems) console.log(`STOP: ${p}`);
    process.exitCode = 1;
    return;
  }
  const token = await publicLimiter.schedule(() =>
    Token.fromId(client, TokenId.fromString(status.token!.tokenId!)),
  );
  const read = new PltRail({ client, links, tokenId: status.token!.tokenId! });
  const balance = await publicLimiter.schedule(() => read.balanceOf(drill.wallet));
  const buyerBalance = await publicLimiter.schedule(() => read.balanceOf(buyer));
  const checks = {
    drillBalance: balance >= yen(100),
    sellerAllowed: await publicLimiter.schedule(() => read.isAllowed(seller)),
    buyerBalance: buyerBalance >= yen(1),
    unlistedIsUnlisted: !(await publicLimiter.schedule(() => read.isAllowed(unlisted))),
    drillNotDenied: !(await publicLimiter.schedule(() => read.isDenied(drill.wallet))),
  };
  console.log(
    `preflight: #${drill.number} balance ${toDecimalString(balance, decimals)}, ${JSON.stringify(checks)}`,
  );
  if (Object.values(checks).some((ok) => !ok)) {
    console.log('STOP: preflight failed');
    process.exitCode = 1;
    return;
  }
  if (!process.argv.includes('--confirm')) {
    console.log(
      'Preflight only. Add --confirm to run the drill (the revocation cannot be undone).',
    );
    return;
  }

  // 1. The leak: the attacker holds agent-b's key.
  const leaked = loadAccountKey(keyExportPath('agent-b'));
  const ownerB = loadAccountKey(keyExportPath('owner-b'));
  const agentA = loadAccountKey(keyExportPath('agent-a'));
  const before = (await get<{ entries: Array<{ seq: number }> }>('/kya/evidence')).entries.length;

  const rec = new DrillRecorder({
    network: config.network,
    rail: 'plt',
    agentId: drill.agentId,
    agentWallet: drill.wallet,
  });
  console.log(`drill record: ${rec.file}`);
  const record = await runDrill(
    rec,
    {
      attackerPays: () =>
        transferPlt(client, links, token, leaked, { to: seller, amount: yen(100), memo: 'drill' }),
      ownerRevokes: () => writer.revoke(ownerB, drill.agentId, 'drill: the agent key leaked'),
      waitForFreeze: async () => {
        for (let i = 0; i < 120; i++) {
          const ev = await get<{
            entries: Array<{ seq: number; kind: string; payload: { tx?: TxRef } }>;
          }>(`/kya/evidence?agentId=${drill.agentId}`);
          const freeze = ev.entries.find((e) => e.kind === 'freeze' && e.seq >= before);
          if (freeze) {
            if (!freeze.payload.tx) throw new Error('the freeze entry has no transaction');
            return freeze.payload.tx;
          }
          await sleep(1_000);
        }
        throw new Error('no freeze entry from the Desk within 120 s');
      },
      listedPaysUnlisted: () =>
        transferPlt(client, links, token, agentA, { to: unlisted, amount: yen(1), memo: 'drill' }),
    },
    `The attacker script read agent-b's key file and signs with it directly through the SDK.`,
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
