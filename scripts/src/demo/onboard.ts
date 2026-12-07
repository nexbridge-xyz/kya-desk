/**
 * Demo: onboard agents through the Desk's HTTP API, on testnet: agent-a (#1679, Tier 2), the
 * seller (#1680, Tier 3) and, with --agents, owner-b's drill agents at Tier 2: drill = agent-b
 * (#1751, drilled on 2026-12-05), agent-e = agent-e (#1766, for the 2026-12-07 recording).
 *
 *   pnpm demo:onboard [--desk http://127.0.0.1:8410]   # buyer and seller, then the refusal demos
 *   pnpm demo:onboard --agents agent-e                 # only the listed agents, no refusal demos
 *   pnpm demo:onboard --spawn      # starts its own Desk on a free port (never beside a running one)
 *
 * By default it talks to the running Desk (one Desk, one log); it never starts a second Desk
 * that writes the same log. The Desk loads only the desk-ops key (and, on a chain rail, the
 * issuer key). This script plays everyone else, with fresh nonces and fresh owner proofs on
 * every run:
 *   - each agent wallet signs the Desk's one-time challenge;
 *   - the owner's stand-in wallet answers the owner proof request and signs the mandate;
 *   - the seller's stand-in wallet answers the business proof request.
 * Then, on a run without --agents, three refusal demos: the same signed challenge sent again, a
 * challenge signed by a wallet that is not the registered agent wallet, and an expired mandate.
 * Writes evidence/phase1/onboarding.<rail>.json, or onboarding.<rail>.<agents>.<time>.json when
 * that file exists (an evidence file is never overwritten); the Desk appends decision records to
 * its log.
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  mandateMessage,
  randomNonce,
  signAccountMessage,
  loadAccountKey,
} from '@kya-desk/kya-core';
import type { AccountKey, CheckResult, DecisionRecord, Mandate } from '@kya-desk/kya-core';
import { REPO_ROOT, evidenceDir } from '../lib/env.js';
import { deskGuard } from '../lib/desk-guard.js';
import { keyExportPath } from '../lib/keystore.js';
import { scriptContext } from '../lib/context.js';
import { answerProofRequest } from '../owner-wallet/prove.js';
import { DRILL_AGENTS, onboardPlan, onboardingFileName } from './onboard-agents.js';
import { anchorsOf, readAnchor } from '../lib/anchors.js';
import { deskAnswer } from '../lib/desk-answer.js';

const json = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));

let DESK = '';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function call<T>(
  method: 'GET' | 'POST',
  route: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await fetch(`${DESK}${route}`, {
    method,
    ...(body !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: json(body) }
      : {}),
  });
  return deskAnswer<T>(method, route, res.status, await res.text());
}

/** Starts the Desk on a free port (KYA_DESK_PORT=0) and resolves with the address it prints. */
function startDesk(): { stop: () => void; address: Promise<string> } {
  const child = spawn(path.join(REPO_ROOT, 'node_modules/.bin/tsx'), ['apps/desk/src/index.ts'], {
    cwd: REPO_ROOT,
    env: { ...process.env, KYA_DESK_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const address = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('the Desk did not start within 60 seconds')),
      60_000,
    );
    const print = (chunk: Buffer) => {
      for (const line of chunk.toString().trimEnd().split('\n')) {
        console.log(`  [desk] ${line}`);
        const m = /^KYA Desk on (http:\/\/127\.0\.0\.1:\d+) /.exec(line);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]!);
        }
      }
    };
    child.stdout.on('data', print);
    child.stderr.on('data', print);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the Desk exited with code ${String(code)}`));
    });
  });
  return { stop: () => child.kill('SIGTERM'), address };
}

interface Applied {
  ok: boolean;
  applicationId: string;
  agentId: string;
  agentWallet: string;
  ownerAccount: string;
  challenge: { message: string; expiresAt: string };
  proofRequest?: unknown;
  proofRequestTx?: { explorerUrl: string };
  mandate?: {
    fields: Pick<Mandate, 'version' | 'agentId' | 'agentWallet' | 'ownerAccount' | 'token'>;
  };
  error?: string;
}

interface Completed {
  ok: boolean;
  outcome?: 'approved' | 'rejected';
  failed?: CheckResult[];
  record?: DecisionRecord;
  evidence?: { seq: number; hash: string };
  status?: number;
  error?: string;
  checks?: CheckResult[];
}

function printDecision(label: string, done: Completed): void {
  if (!done.ok || !done.record) {
    console.log(`  ${label}: refused (${done.error ?? 'no detail'})`);
    return;
  }
  console.log(`  ${label}: ${done.outcome?.toUpperCase()} (evidence #${done.evidence?.seq})`);
  for (const c of done.record.checks)
    console.log(`    ${c.passed ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`);
  for (const t of done.record.txs) console.log(`    tx ${t.outcome}: ${t.explorerUrl}`);
}

const signChallenge = (key: AccountKey, message: string) =>
  signAccountMessage(key.address, message, key.signer);

async function signedMandate(owner: AccountKey, applied: Applied, expiresAt: Date) {
  if (!applied.mandate) throw new Error('the Desk did not return mandate fields');
  const mandate: Mandate = {
    ...applied.mandate.fields,
    balanceCap: '30000.00',
    dailyLoad: '10000.00',
    expiresAt: expiresAt.toISOString(),
    purpose: 'Pay registered sellers for FX quotes',
    nonce: randomNonce(),
  };
  return {
    mandate,
    signature: await signAccountMessage(owner.address, mandateMessage(mandate), owner.signer),
  };
}

async function main(): Promise<void> {
  const { client, links } = scriptContext();
  const plan = onboardPlan(process.argv.slice(2));
  const agents = new Set(plan.agents);
  const refusals = plan.refusals;
  const keys = {
    agentA: loadAccountKey(keyExportPath('agent-a')),
    ownerA: loadAccountKey(keyExportPath('owner-a')),
    seller: loadAccountKey(keyExportPath('seller')),
  };
  let desk: { stop: () => void; address: Promise<string> };
  if (process.argv.includes('--spawn')) {
    // A spawned Desk writes the live log too: refuse while another Desk writes it, or when unsure.
    const port = Number(process.env.KYA_DESK_PORT ?? 8410);
    const guard = await deskGuard(
      path.resolve(REPO_ROOT, process.env.KYA_EVIDENCE_LOG ?? 'evidence/desk-log.jsonl'),
      {
        root: REPO_ROOT,
        port,
      },
    );
    if (guard.state === 'writes' || guard.state === 'unknown') {
      throw new Error(
        `--spawn refused: ${guard.state === 'writes' ? 'a running Desk writes the log' : guard.reason}`,
      );
    }
    desk = startDesk();
  } else {
    const url = arg('desk') ?? `http://127.0.0.1:${process.env.KYA_DESK_PORT ?? 8410}`;
    desk = { stop: () => undefined, address: Promise.resolve(url) };
  }
  const steps: Record<string, unknown> = {};
  const started = Date.now();
  try {
    DESK = await desk.address;
    const health = await call<{ rail?: string; network?: string }>('GET', '/health');
    if (!health.body.rail || !health.body.network) {
      throw new Error(`${DESK} does not answer like the Desk: ${json(health.body)}`);
    }
    console.log(`Desk is up: ${health.body.network}, ${health.body.rail} rail\n`);

    const completed: Completed[] = [];
    if (agents.has('buyer')) {
      // --- agent-a, Tier 2: verified owner -------------------------------------------------------
      console.log('[agent-a] Tier 2');
      const t = Date.now();
      const a = (
        await call<Applied>('POST', '/kya/apply', { agentId: '8f06000000000000', tier: 2 })
      ).body;
      if (!a.ok) throw new Error(`apply failed: ${json(a)}`);
      console.log(`  challenge issued; proof request anchored: ${a.proofRequestTx?.explorerUrl}`);
      const walletSignature = await signChallenge(keys.agentA, a.challenge.message);
      const ownerProof = await answerProofRequest(
        client,
        { identity: 'owner-a', credNumber: 0 },
        a.proofRequest as never,
      );
      const mandate = await signedMandate(
        keys.ownerA,
        a,
        new Date(Date.now() + 30 * 86_400_000 - (Date.now() % 60_000)),
      );
      const completeA = { applicationId: a.applicationId, walletSignature, ownerProof, mandate };
      const doneA = (await call<Completed>('POST', '/kya/complete', completeA)).body;
      printDecision('decision', doneA);
      // The owner's signed mandate: its hash is record.mandateHash, and the signature verifies
      // against the owner account's on-chain keys. It holds no personal data.
      steps.agentA = { apply: a, signedMandate: mandate, complete: doneA, ms: Date.now() - t };

      const replay = await call<Completed>('POST', '/kya/complete', completeA);
      printDecision('replayed challenge', replay.body);
      steps.replayedChallenge = { status: replay.status, body: replay.body };
      completed.push(doneA, replay.body);
    }

    if (agents.has('seller')) {
      // --- seller, Tier 3: business ---------------------------------------------------------------
      console.log('\n[seller] Tier 3');
      const t = Date.now();
      const s = (
        await call<Applied>('POST', '/kya/apply', { agentId: '9006000000000000', tier: 3 })
      ).body;
      if (!s.ok) throw new Error(`apply failed: ${json(s)}`);
      console.log(`  challenge issued; proof request anchored: ${s.proofRequestTx?.explorerUrl}`);
      const doneS = (
        await call<Completed>('POST', '/kya/complete', {
          applicationId: s.applicationId,
          walletSignature: await signChallenge(keys.seller, s.challenge.message),
          ownerProof: await answerProofRequest(
            client,
            { identity: 'seller', credNumber: 0 },
            s.proofRequest as never,
          ),
        })
      ).body;
      printDecision('decision', doneS);
      steps.seller = { apply: s, complete: doneS, ms: Date.now() - t };
      completed.push(doneS);
    }

    // --- owner-b's drill agents, Tier 2, owner-b verified ------------------------------------
    for (const name of Object.keys(DRILL_AGENTS)) {
      if (!agents.has(name)) continue;
      const spec = DRILL_AGENTS[name]!;
      const wallet = loadAccountKey(keyExportPath(spec.walletKey));
      const owner = loadAccountKey(keyExportPath(spec.ownerKey));
      console.log(`\n[${spec.walletKey}] Tier 2 (drill agent #${spec.number})`);
      const t0 = Date.now();
      const b = (await call<Applied>('POST', '/kya/apply', { agentId: spec.agentId, tier: 2 }))
        .body;
      if (!b.ok) throw new Error(`apply failed: ${json(b)}`);
      console.log(`  challenge issued; proof request anchored: ${b.proofRequestTx?.explorerUrl}`);
      const mandateB = await signedMandate(
        owner,
        b,
        new Date(Date.now() + 30 * 86_400_000 - (Date.now() % 60_000)),
      );
      const doneB = (
        await call<Completed>('POST', '/kya/complete', {
          applicationId: b.applicationId,
          walletSignature: await signChallenge(wallet, b.challenge.message),
          ownerProof: await answerProofRequest(
            client,
            { identity: spec.ownerKey, credNumber: 0 },
            b.proofRequest as never,
          ),
          mandate: mandateB,
        })
      ).body;
      printDecision('decision', doneB);
      steps[spec.stepKey] = {
        apply: b,
        signedMandate: mandateB,
        complete: doneB,
        ms: Date.now() - t0,
      };
      completed.push(doneB);
    }

    if (refusals) {
      // --- refusals ---------------------------------------------------------------------------------
      console.log('\n[refusals]');
      const w = (
        await call<Applied>('POST', '/kya/apply', { agentId: '8f06000000000000', tier: 1 })
      ).body;
      const wrongWallet = (
        await call<Completed>('POST', '/kya/complete', {
          applicationId: w.applicationId,
          walletSignature: await signChallenge(keys.ownerA, w.challenge.message), // not the agent wallet
        })
      ).body;
      printDecision('challenge signed by another wallet', wrongWallet);
      steps.wrongWallet = wrongWallet;

      const e = (
        await call<Applied>('POST', '/kya/apply', { agentId: '8f06000000000000', tier: 2 })
      ).body;
      const expired = await signedMandate(
        keys.ownerA,
        e,
        new Date(Date.now() - 86_400_000 - (Date.now() % 60_000)),
      );
      const doneE = (
        await call<Completed>('POST', '/kya/complete', {
          applicationId: e.applicationId,
          walletSignature: await signChallenge(keys.agentA, e.challenge.message),
          ownerProof: await answerProofRequest(
            client,
            { identity: 'owner-a', credNumber: 0 },
            e.proofRequest as never,
          ),
          mandate: expired,
        })
      ).body;
      printDecision('expired mandate', doneE);
      steps.expiredMandate = doneE;
      completed.push(wrongWallet, doneE);
    }

    const log = (
      await call<{ chain: unknown; entries: Array<{ seq: number; kind: string; hash: string }> }>(
        'GET',
        '/evidence',
      )
    ).body;
    console.log(`\nevidence log: ${json(log.chain)}`);
    // Read every anchor of this run back from the chain: what RegisterData actually stored. A
    // decision also names its allow-list entry and first load; those are not anchors.
    const chainTxs = completed
      .flatMap((d) => d.record?.txs ?? [])
      .filter((t) => !t.explorerUrl.startsWith('fake://'))
      .map((t) => t.hash);
    const reads = [];
    for (const tx of chainTxs) {
      reads.push({ tx, read: await readAnchor(client, links, tx) });
      await new Promise((r) => setTimeout(r, 550));
    }
    const { anchors, unread } = anchorsOf(reads);
    console.log(
      `decoded ${anchors.length} anchors from the chain` +
        (unread.length
          ? `; not decoded: ${unread.map((u) => `${u.tx.slice(0, 10)}… (${u.why})`).join(', ')}`
          : ''),
    );
    const file = evidenceDir(
      'phase1',
      onboardingFileName(
        health.body.rail,
        [...agents],
        new Date(started),
        existsSync(evidenceDir('phase1', `onboarding.${health.body.rail}.json`)),
      ),
    );
    writeFileSync(
      file,
      JSON.stringify(
        {
          demo: 'onboard',
          rail: health.body.rail,
          network: health.body.network,
          note:
            health.body.rail === 'fake'
              ? 'Token operations ran on FakeRail (links start with fake://) because KYAJPY is not issued yet. Registry reads, badge checks, signatures, proofs and anchors are live on testnet.'
              : 'All operations are live on testnet.',
          ranAt: new Date(started).toISOString(),
          totalMs: Date.now() - started,
          steps,
          anchors,
          ...(unread.length ? { anchorsNotDecoded: unread } : {}),
          evidenceChain: log.chain,
          evidenceEntries: log.entries.map((x) => ({ seq: x.seq, kind: x.kind, hash: x.hash })),
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`wrote ${path.relative(process.cwd(), file)}`);
  } finally {
    desk.stop();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
