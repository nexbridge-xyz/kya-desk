/**
 * `pnpm verify`: checks the Desk's evidence log against the chain. Read-only; needs no key.
 *
 *   pnpm verify [--log evidence/desk-log.jsonl] [--skip-txs]
 *
 * 1. The log's hash chain.
 * 2. Every head anchor (`anchor` entries, KYAH/1): read back from the chain, sent by desk-ops,
 *    naming the same seq and hash as the entry it anchored.
 * 3. On a chain rail (after a rail.switch to plt or cis2): every transaction the log records
 *    since the switch is finalized with the recorded outcome, and every known account's
 *    allow-list and deny-list state matches the log (lib/verify-chain.ts). On FakeRail there is
 *    no token state on chain to compare, and the tool says so.
 *
 * Exit code 1 on any error. Reads go through the 2-a-second limiter.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  TransactionHash,
  TransactionKindString,
  TransactionStatusEnum,
  isKnown,
} from '@concordium/web-sdk';
import { EvidenceLog, TESTNET_ACCOUNTS } from '@kya-desk/kya-core';
import type { EvidenceEntry, RailSwitchPayload, TxRef } from '@kya-desk/kya-core';
import { readAnchor } from '../lib/anchors.js';
import { scriptContext } from '../lib/context.js';
import { REPO_ROOT, evidenceDir } from '../lib/env.js';
import { compareWithChain, expectedListings, sinceSwitch } from '../lib/verify-chain.js';
import { isChainToken, readRail, tokenLabel } from '../lib/token-rail.js';
import type { Finding } from '../lib/verify-chain.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Every transaction reference in an entry's payload, wherever it sits. */
function txRefs(value: unknown, out: TxRef[] = []): TxRef[] {
  if (Array.isArray(value)) for (const v of value) txRefs(v, out);
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (
      typeof o.hash === 'string' &&
      /^[0-9a-f]{64}$/.test(o.hash) &&
      typeof o.outcome === 'string'
    ) {
      out.push(o as unknown as TxRef);
    }
    for (const v of Object.values(o)) txRefs(v, out);
  }
  return out;
}

function knownAccounts(): string[] {
  const out = new Set<string>(Object.values(TESTNET_ACCOUNTS));
  try {
    const file = JSON.parse(readFileSync(evidenceDir('accounts.json'), 'utf8')) as {
      accounts: Array<{ address: string }>;
    };
    for (const a of file.accounts) out.add(a.address);
  } catch {
    // no accounts file: the built-in list only
  }
  return [...out];
}

async function main(): Promise<void> {
  const file = path.resolve(REPO_ROOT, arg('log') ?? 'evidence/desk-log.jsonl');
  const { config, client, links, publicLimiter } = scriptContext();
  const findings: Finding[] = [];
  const error = (account: string, message: string) =>
    findings.push({ severity: 'error', account, message });

  // 1. Hash chain.
  const log = new EvidenceLog(file);
  const chain = log.verify();
  if (!chain.ok) {
    console.log(`BROKEN ${path.relative(REPO_ROOT, file)}: ${JSON.stringify(chain)}`);
    process.exitCode = 1;
    return;
  }
  const entries: readonly EvidenceEntry[] = log.entries();
  console.log(`hash chain: ok, ${chain.count} entries, head ${chain.head}`);

  // 2. Head anchors.
  const deskOps = TESTNET_ACCOUNTS['desk-ops'];
  const anchors = entries.filter(
    (e) => e.kind === 'anchor' && (e.payload as { format?: string }).format === 'KYAH/1',
  );
  for (const e of anchors) {
    const p = e.payload as { head: { seq: number; hash: string }; tx: TxRef };
    const named = entries.find((x) => x.seq === p.head.seq);
    if (!named || named.hash !== p.head.hash) {
      error(
        deskOps,
        `anchor entry ${e.seq} names seq ${p.head.seq} with a hash the log does not have`,
      );
      continue;
    }
    const onChain = await publicLimiter.schedule(() => readAnchor(client, links, p.tx.hash));
    if (typeof onChain === 'string') {
      error(deskOps, `anchor entry ${e.seq}: ${p.tx.hash} ${onChain}`);
      continue;
    }
    const a = onChain.anchor as { type?: string; seq?: number; hash?: string };
    if (onChain.sender !== deskOps)
      error(deskOps, `anchor ${p.tx.hash} was sent by ${onChain.sender}`);
    if (a.type !== 'KYAH' || a.seq !== p.head.seq || a.hash !== p.head.hash) {
      error(
        deskOps,
        `anchor ${p.tx.hash} holds ${JSON.stringify(a)}, not seq ${p.head.seq} ${p.head.hash}`,
      );
    }
  }
  console.log(
    anchors.length
      ? `head anchors: ${anchors.length} checked`
      : 'head anchors: none yet (the head is not anchored)',
  );

  // 3. Chain rail: transactions and list state.
  const since = sinceSwitch(entries);
  if (since.rail === 'fake') {
    console.log(
      'token rail: FakeRail since the start of the log or the last switch; no token state on chain to compare.',
    );
  } else {
    const token = (entries[since.from - 1]!.payload as RailSwitchPayload).token;
    if (!process.argv.includes('--skip-txs')) {
      const refs = since.entries.flatMap((e) => txRefs(e.payload).map((tx) => ({ e, tx })));
      for (const { e, tx } of refs) {
        const status = await publicLimiter.schedule(() =>
          client.getBlockItemStatus(TransactionHash.fromHexString(tx.hash)),
        );
        if (status.status !== TransactionStatusEnum.Finalized) {
          error('', `entry ${e.seq}: tx ${tx.hash} is ${status.status}, not finalized`);
          continue;
        }
        const summary = status.outcome.summary;
        const failed =
          isKnown(summary) &&
          'transactionType' in summary &&
          summary.transactionType === TransactionKindString.Failed;
        if ((tx.outcome === 'success') === failed) {
          error(
            '',
            `entry ${e.seq}: tx ${tx.hash} recorded as ${tx.outcome}, chain says ${failed ? 'rejected' : 'success'}`,
          );
        }
      }
      console.log(`transactions since the switch: ${refs.length} checked`);
    }
    if (!isChainToken(token) || token.rail !== since.rail) {
      console.log(
        `list state: the switch entry names no ${since.rail} token; not compared (entries before 2026-12-04 lack it)`,
      );
    } else {
      const rail = readRail(token, client, links);
      // A token that does not exist reads as "on no list": say so instead of listing mismatches.
      const info = await publicLimiter.schedule(() => rail.info()).catch((e: unknown) => e);
      if (info instanceof Error) {
        error('', `token ${tokenLabel(token)} cannot be read on chain: ${info.message}`);
        for (const f of findings)
          console.log(`${f.severity.toUpperCase()} ${f.account}: ${f.message}`);
        process.exitCode = 1;
        return;
      }
      const reader = {
        isAllowed: (a: string) => publicLimiter.schedule(() => rail.isAllowed(a)),
        isDenied: (a: string) => publicLimiter.schedule(() => rail.isDenied(a)),
      };
      const expected = expectedListings(since.entries);
      const r = await compareWithChain(
        expected,
        knownAccounts(),
        reader,
        config.token.governanceAccount,
      );
      findings.push(...r.findings);
      console.log(
        `list state (${tokenLabel(token)}): ${r.checked} accounts compared, ${expected.size} listed in the log`,
      );
    }
  }

  for (const f of findings) console.log(`${f.severity.toUpperCase()} ${f.account}: ${f.message}`);
  if (findings.some((f) => f.severity === 'error')) process.exitCode = 1;
  else console.log('verify: ok');
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
