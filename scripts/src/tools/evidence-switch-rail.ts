/**
 * Records that the Desk's token steps move to another rail, as one more entry in the same hash
 * chain. Every listing before it ends, no balance carries over and open applications are
 * dropped; agents are then onboarded again through the normal paths. Run it with the Desk that
 * writes this log stopped (it keeps the chain's head in memory); a Desk on the new rail refuses
 * to start until this entry exists. A rehearsal on a copy (--log <copy>) can run beside a Desk.
 *
 *   pnpm evidence:switch-rail --to plt [--log evidence/desk-log.jsonl] [--note "<extra text>"]
 */
import path from 'node:path';
import { EvidenceLog, REPO_ROOT } from '@kya-desk/kya-core';
import type { RailSwitchPayload, TokenRail } from '@kya-desk/kya-core';

const RAILS: readonly TokenRail['kind'][] = ['fake', 'plt', 'cis2'];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The log a Desk on the local port writes, as /kya/status names it; undefined when none answers. */
async function runningDeskLog(): Promise<string | undefined> {
  const port = Number(process.env.KYA_DESK_PORT ?? 8410);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/kya/status`, {
      signal: AbortSignal.timeout(1_000),
    });
    const status = (await res.json()) as { evidenceLog?: string };
    // A Desk too old to say which log it writes is treated as writing the live one.
    return path.resolve(REPO_ROOT, status.evidenceLog ?? 'evidence/desk-log.jsonl');
  } catch {
    return undefined;
  }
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
  // The Desk keeps the chain's head in memory: never append to the log a running Desk writes.
  if ((await runningDeskLog()) === file) {
    throw new Error(`A running Desk writes ${file}: stop it first.`);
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
  const from: TokenRail['kind'] =
    last < 0 ? 'fake' : (entries[last]!.payload as RailSwitchPayload).to;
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
  const before =
    from === 'fake'
      ? 'FakeRail, an in-memory stand-in for the token with synthetic transaction hashes and fake:// links'
      : `the ${from} rail`;
  const payload: RailSwitchPayload = {
    from,
    to,
    endedListings: [...listings.values()],
    note:
      `Every token step before this entry ran on ${before}. From here on the Desk's token steps run on the ${to} rail. ` +
      'Every listing above ends here, no balance carries over, and applications opened before it are dropped; agents are onboarded again through the normal paths.' +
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
