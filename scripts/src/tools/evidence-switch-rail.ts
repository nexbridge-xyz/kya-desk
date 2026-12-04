/**
 * Records that the Desk's token steps move to another rail, as one more entry in the same hash
 * chain. The entry names the token exactly (the PLT's token id, or the CIS-2 contract and token
 * id) and the network. Every listing before it ends, no balance carries over and open
 * applications are dropped; agents are then onboarded again through the normal paths.
 *
 * Run it with the Desk that writes this log stopped (it keeps the chain's head in memory): the
 * tool asks the Desk's /kya/status which log it writes and, when that does not answer, checks
 * that nothing listens on the Desk port; when it cannot tell, it refuses. A Desk on the new rail
 * refuses to start until this entry exists. A rehearsal on a copy (--log <copy>) can run beside
 * a Desk.
 *
 *   pnpm evidence:switch-rail --to plt [--log evidence/desk-log.jsonl] [--note "<extra text>"]
 *   pnpm evidence:switch-rail --to cis2 --contract <index>,<subindex> [--token-id <hex>] ...
 */
import path from 'node:path';
import { EvidenceLog, REPO_ROOT, loadConfig } from '@kya-desk/kya-core';
import type { RailSwitchPayload, RailToken, TokenRail } from '@kya-desk/kya-core';
import { deskGuard } from '../lib/desk-guard.js';

const RAILS: readonly TokenRail['kind'][] = ['fake', 'plt', 'cis2'];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The token the steps after the switch use, from the config and the flags. */
function railToken(to: TokenRail['kind']): RailToken {
  const config = loadConfig();
  if (to === 'fake') return { rail: 'fake' };
  if (to === 'plt') return { rail: 'plt', network: config.network, tokenId: config.token.id };
  const m = /^(\d+),(\d+)$/.exec(arg('contract') ?? '');
  if (!m) throw new Error('--to cis2 needs --contract <index>,<subindex>');
  const tokenId = arg('token-id') ?? '';
  if (!/^([0-9a-f]{2})*$/.test(tokenId)) throw new Error('--token-id is lowercase hex');
  return {
    rail: 'cis2',
    network: config.network,
    contract: { index: m[1]!, subindex: m[2]! },
    tokenId,
  };
}

/** The token in plain words, for the note. */
function tokenWords(t: RailToken, symbol: string): string {
  if (t.rail === 'fake') {
    return 'FakeRail, an in-memory stand-in for the token with synthetic transaction hashes and fake:// links';
  }
  if (t.rail === 'plt') {
    return `${symbol}, a Protocol-Level Token on Concordium ${t.network} with the token id ${t.tokenId}`;
  }
  const id = t.tokenId === '' ? 'the empty token id' : `the token id ${t.tokenId}`;
  return `${symbol} as a CIS-2 contract token on Concordium ${t.network}: contract <${t.contract.index},${t.contract.subindex}>, ${id}`;
}

async function main(): Promise<void> {
  const to = arg('to') as TokenRail['kind'] | undefined;
  if (!to || !RAILS.includes(to)) {
    console.error(
      'usage: evidence:switch-rail --to plt|cis2|fake [--log <file>] [--note "<text>"]',
    );
    process.exit(2);
  }
  const file = path.resolve(REPO_ROOT, arg('log') ?? 'evidence/desk-log.jsonl');
  const token = railToken(to);
  // The Desk keeps the chain's head in memory: never append to the log a running Desk writes.
  const guard = await deskGuard(file, {
    root: REPO_ROOT,
    port: Number(process.env.KYA_DESK_PORT ?? 8410),
  });
  if (guard.state === 'writes') throw new Error(`A running Desk writes ${file}: stop it first.`);
  if (guard.state === 'unknown') {
    throw new Error(`Cannot tell whether a running Desk writes ${file}: ${guard.reason}.`);
  }
  const log = new EvidenceLog(file);
  const check = log.verify();
  if (!check.ok) throw new Error(`the log is broken: ${JSON.stringify(check)}`);

  const entries = log.entries();
  let last = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]?.kind === 'rail.switch') {
      last = i;
      break;
    }
  }
  const lastSwitch = last < 0 ? undefined : (entries[last]!.payload as RailSwitchPayload);
  const from: TokenRail['kind'] = lastSwitch?.to ?? 'fake';
  if (from === to) throw new Error(`the log's token steps already run on ${to}`);

  // The listings since the last switch, as the Desk rebuilds them: approved decisions.
  const listings = new Map<string, RailSwitchPayload['endedListings'][number]>();
  for (const e of entries.slice(last + 1)) {
    const r = (e.payload as { record?: { outcome?: string; limits?: unknown } } | undefined)
      ?.record as
      | { agentId: string; agentWallet: string; tier: 1 | 2 | 3; outcome: string; limits?: unknown }
      | undefined;
    if (e.kind === 'decision' && r?.outcome === 'approved' && r.limits) {
      listings.set(r.agentId, { agentId: r.agentId, agentWallet: r.agentWallet, tier: r.tier });
    }
  }
  const symbol = loadConfig().token.id;
  const before = !lastSwitch
    ? tokenWords({ rail: 'fake' }, symbol)
    : lastSwitch.token
      ? tokenWords(lastSwitch.token, symbol)
      : `the ${from} rail`;
  const payload: RailSwitchPayload = {
    from,
    to,
    token,
    endedListings: [...listings.values()],
    note:
      `Every token step before this entry ran on ${before}. ` +
      `From this entry on, the Desk's token steps use ${tokenWords(token, symbol)}. ` +
      'Every listing made before this entry ends here and no balance carries over; applications opened before this entry are dropped, and agents are onboarded again through the normal paths.' +
      (arg('note') ? ` ${arg('note')}` : ''),
  };
  const entry = log.append('rail.switch', payload, { at: new Date() });
  console.log(
    `appended rail.switch seq ${entry.seq} (${from} -> ${to}), ${payload.endedListings.length} listings ended, hash ${entry.hash}`,
  );
  console.log(JSON.stringify(log.verify()));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
