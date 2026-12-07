/**
 * Every testnet transaction this project sent, from the evidence files, checked against the chain.
 *
 *   pnpm testnet:ledger           # prints the ledger and the completeness check
 *   pnpm testnet:ledger --write   # also rewrites the ledger section of docs/TESTNET.md
 *
 * What a transaction was for comes from the evidence file that names it. Sender, sponsor, type,
 * cost and block time come from the chain (getBlockItemStatus, getBlockInfo).
 * Completeness: for each demo account, the number of transactions it sent (its next nonce minus
 * one) must equal the number in this ledger with that sender. Read-only; needs no key.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AccountAddress, TransactionHash, TransactionStatusEnum } from '@concordium/web-sdk';
import { REPO_ROOT, evidenceDir } from '../lib/env.js';
import { scriptContext } from '../lib/context.js';
import {
  afterDrillRows,
  agentLabel,
  contractReason,
  decisionTxLabels,
  rejectedByPhrase,
} from '../lib/ledger-labels.js';
import type { AfterDrillRecord } from '../lib/ledger-labels.js';

interface Entry {
  group: string;
  what: string;
  hash: string;
  source: string;
  /** The outcome the evidence expects (the drill's steps); the chain must agree. */
  expect?: 'success' | 'rejected';
  /** The contract's own reason for an expected rejection, from the evidence file. */
  reason?: string;
}

interface OnChain extends Entry {
  time: Date;
  kind: string;
  sender?: string;
  sponsor?: string;
  costMicroCcd: bigint;
  paidBy?: string;
  outcome: 'success' | 'rejected';
  /** For a rejected transaction: the chain's reject reason (tag, and the contract's code). */
  rejectedBy?: string;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const rel = (file: string) => path.relative(REPO_ROOT, file);
const pause = () => new Promise((r) => setTimeout(r, 550)); // at most 2 requests a second

/** Retries a chain read up to 3 times (1 s, then 3 s apart): public nodes drop the odd call. */
async function withRetry<T>(what: string, read: () => Promise<T>): Promise<T> {
  const waits = [1_000, 3_000];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (e) {
      if (attempt >= waits.length) throw e;
      console.error(`${what} failed (${e instanceof Error ? e.message : String(e)}); retrying`);
      await new Promise((r) => setTimeout(r, waits[attempt]));
    }
  }
}

function collect(): { entries: Entry[]; roles: Map<string, string> } {
  const entries: Entry[] = [];
  const roles = new Map<string, string>();

  const accountsFile = evidenceDir('accounts.json');
  const accounts = readJson<{
    accounts: Array<{
      role: string;
      address: string;
      creationTx?: string;
      faucetTx?: string;
      fundingTxs?: string[];
    }>;
  }>(accountsFile).accounts;
  for (const a of accounts) {
    roles.set(a.address, a.role);
    if (a.creationTx) {
      entries.push({
        group: 'Accounts',
        what: `${a.role}: account created (credential deployment)`,
        hash: a.creationTx,
        source: rel(accountsFile),
      });
    }
    if (a.faucetTx) {
      entries.push({
        group: 'Accounts',
        what: `${a.role}: testnet faucet drop`,
        hash: a.faucetTx,
        source: rel(accountsFile),
      });
    }
    for (const hash of a.fundingTxs ?? []) {
      entries.push({
        group: 'Accounts',
        what: `${a.role}: CCD from its owner for its own fees`,
        hash,
        source: rel(accountsFile),
      });
    }
  }

  const txCheckFile = evidenceDir('phase0', 'tx-check.json');
  const txCheck = readJson<Record<string, { txHash: string }>>(txCheckFile);
  entries.push(
    {
      group: 'Transaction checks (Phase 0)',
      what: 'RegisterData, 28 bytes',
      hash: txCheck.registerData!.txHash,
      source: rel(txCheckFile),
    },
    {
      group: 'Transaction checks (Phase 0)',
      what: 'Sponsored RegisterData (agent-a sends, owner-a pays)',
      hash: txCheck.sponsoredRegisterData!.txHash,
      source: rel(txCheckFile),
    },
  );

  const agentsFile = evidenceDir('phase1', 'agents.json');
  const agents = readJson<{
    agents: Array<{
      role: string;
      tokenNumber: string;
      registerTx: { hash: string };
      setWalletTx?: { hash: string };
      setUriTx: { hash: string };
    }>;
  }>(agentsFile).agents;
  for (const a of agents) {
    const g = 'Agent Registry (Phase 1)';
    const src = rel(agentsFile);
    entries.push({
      group: g,
      what: `${a.role}: register agent #${a.tokenNumber}`,
      hash: a.registerTx.hash,
      source: src,
    });
    if (a.setWalletTx) {
      entries.push({
        group: g,
        what: `${a.role}: setAgentWallet (signed by the new wallet)`,
        hash: a.setWalletTx.hash,
        source: src,
      });
    }
    entries.push({
      group: g,
      what: `${a.role}: setAgentURI (agent card hash pinned)`,
      hash: a.setUriTx.hash,
      source: src,
    });
  }

  const proofsFile = evidenceDir('phase1', 'owner-proofs.json');
  const proofs = readJson<{
    results: Array<{
      agent: string;
      kind: string;
      requestAnchorTx: { hash: string };
      auditRecord?: { anchorTx?: { hash: string } };
    }>;
  }>(proofsFile).results;
  for (const p of proofs) {
    const g = 'Owner and business proofs (Phase 1)';
    entries.push({
      group: g,
      what: `${p.agent}: ${p.kind} proof request anchor`,
      hash: p.requestAnchorTx.hash,
      source: rel(proofsFile),
    });
    if (p.auditRecord?.anchorTx) {
      entries.push({
        group: g,
        what: `${p.agent}: audit record anchor`,
        hash: p.auditRecord.anchorTx.hash,
        source: rel(proofsFile),
      });
    }
  }

  const checkFile = evidenceDir('phase1', 'proof-check-runs.json');
  for (const a of readJson<{ anchors: Array<{ agent: string; anchor: string; hash: string }> }>(
    checkFile,
  ).anchors) {
    entries.push({
      group: 'Owner and business proofs (Phase 1)',
      what: `${a.agent}: ${a.anchor} from a test of the owner-proof checks`,
      hash: a.hash,
      source: rel(checkFile),
    });
  }

  // The Desk's live log: decisions before the first rail.switch ran on FakeRail and anchor only
  // proofs; after it, every chain transaction a decision names, plus head anchors and freezes.
  const logFile = evidenceDir('desk-log.jsonl');
  type TxRef = { hash: string; explorerUrl?: string };
  const log = readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map(
      (l) =>
        JSON.parse(l) as {
          seq: number;
          kind: string;
          agentId?: string;
          payload: {
            to?: string;
            amount?: string;
            reason?: string;
            head?: { seq: number };
            agentId?: string;
            tx?: TxRef;
            record?: { agentId: string; tier: number; outcome: string; txs: TxRef[] };
          };
        },
    );
  const loads = new Map<string, string>();
  for (const e of log) {
    if (e.kind === 'load' && e.payload.tx && e.payload.amount) {
      loads.set(e.payload.tx.hash, e.payload.amount);
    }
  }
  let rail = 'fake';
  const logEntries: Entry[] = [];
  for (const e of log) {
    if (e.kind === 'rail.switch') rail = e.payload.to ?? rail;
    const r = e.payload.record;
    if (e.kind === 'decision' && r) {
      const txs = r.txs.filter((t) => !t.explorerUrl?.startsWith('fake://'));
      if (rail === 'fake') {
        txs.forEach((t, i) =>
          logEntries.push({
            group: 'Onboarding through the Desk (Phase 1, token on FakeRail)',
            what: `${agentLabel(r.agentId)}, Tier ${r.tier}, ${r.outcome} (evidence #${e.seq}): ${i === 0 ? 'proof request anchor' : 'audit record anchor'}`,
            hash: t.hash,
            source: rel(logFile),
          }),
        );
      } else {
        for (const l of decisionTxLabels(
          { seq: e.seq, ...r, txHashes: txs.map((t) => t.hash) },
          loads,
        )) {
          logEntries.push({
            group: 'Onboarding on the KYAJPY contract token',
            what: l.what,
            hash: l.hash,
            source: rel(logFile),
          });
        }
      }
    }
    if (e.kind === 'anchor' && e.payload.tx && e.payload.head) {
      logEntries.push({
        group: 'Evidence log head anchors',
        what: `Head entry ${e.payload.head.seq} anchored in evidence #${e.seq}, reason: ${e.payload.reason ?? 'none given'}`,
        hash: e.payload.tx.hash,
        source: rel(logFile),
      });
    }
    if (e.kind === 'freeze' && e.payload.tx) {
      logEntries.push({
        group: 'Freeze drill',
        what: `The Desk's watcher puts ${agentLabel(e.agentId ?? e.payload.agentId ?? '')}'s wallet on the deny list (evidence #${e.seq})`,
        hash: e.payload.tx.hash,
        source: rel(logFile),
      });
    }
  }

  // The CIS-2 contract token: deploy, init, mint, the issuer's own allow-list entry.
  const deployFile = evidenceDir('cis2-deploy.json');
  if (existsSync(deployFile)) {
    const d = readJson<{ txs: Record<string, { hash: string }>; contract?: { index: string } }>(
      deployFile,
    );
    const what: Record<string, string> = {
      deployModule: 'Deploy the KYAJPY CIS-2 module',
      init: `Initialize the contract <${d.contract?.index ?? '?'},0>; the issuer is its governance account`,
      mint: "Mint the initial supply to the issuer's treasury",
      allowIssuer: 'Add the issuer to its own allow list',
    };
    for (const [k, t] of Object.entries(d.txs)) {
      entries.push({
        group: 'KYAJPY contract token',
        what: what[k] ?? k,
        hash: t.hash,
        source: rel(deployFile),
      });
    }
  }

  // Drill records: every step with a transaction, and the outcome the step expects.
  const drillFiles = readdirSync(evidenceDir())
    .filter((f) => /^drill-.*\.json$/.test(f))
    .sort();
  for (const f of drillFiles) {
    const file = evidenceDir(f);
    const drill = readJson<{
      steps: Array<{
        label: string;
        expectOutcome?: 'success' | 'rejected';
        tx?: { hash: string; rejectReason?: string };
      }>;
    }>(file);
    for (const step of drill.steps) {
      if (!step.tx) continue;
      const reason = contractReason(step.tx.rejectReason);
      entries.push({
        group: 'Freeze drill',
        what: `Drill: ${step.label}`,
        hash: step.tx.hash,
        source: rel(file),
        ...(step.expectOutcome ? { expect: step.expectOutcome } : {}),
        ...(reason ? { reason } : {}),
      });
    }
  }
  // Transfers sent by hand after a drill whose own steps did not reach the chain, each with the
  // outcome its record expected; the chain must agree.
  for (const f of readdirSync(evidenceDir())
    .filter((f) => /^after-drill-transfers-.*\.json$/.test(f))
    .sort()) {
    const file = evidenceDir(f);
    for (const row of afterDrillRows(readJson<AfterDrillRecord>(file))) {
      entries.push({ group: 'Freeze drill', source: rel(file), ...row });
    }
  }
  // A freeze is in the drill record and in the log; list it once, from the drill.
  const known = new Set(entries.map((e) => e.hash));
  entries.push(...logEntries.filter((e) => !known.has(e.hash)));

  // The first CCD loop ran against a stand-in Desk; the rerun against the shared Desk on 8410.
  // The fee column is read from the chain for each payment, since fees vary per transaction.
  for (const [name, where] of [
    ['ccd-loop.json', ''],
    ['ccd-loop-desk.json', ', with the Desk'],
  ] as const) {
    const loopFile = evidenceDir('phase2', name);
    if (!existsSync(loopFile)) continue;
    for (const p of readJson<{ payments: Array<{ path: string; hash: string }> }>(loopFile)
      .payments) {
      entries.push({
        group: 'x402 payments in CCD (Phase 2)',
        what: `agent-a (#1679) pays the seller 0.05 CCD over x402, fee sponsored by desk-ops (${p.path.split(':')[0]}${where})`,
        hash: p.hash,
        source: rel(loopFile),
      });
    }
  }

  // Paid calls in the agent's payment log that the loop files above do not name.
  const agentLog = evidenceDir('agent-log.ccd.jsonl');
  if (existsSync(agentLog)) {
    const listed = new Set(entries.map((e) => e.hash));
    for (const line of readFileSync(agentLog, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const e = JSON.parse(line) as {
        kind: string;
        at: string;
        payload: { tx?: string; amount?: string; asset?: string };
      };
      const tx = e.payload.tx;
      if (e.kind !== 'payment' || !tx || listed.has(tx)) continue;
      entries.push({
        group: 'x402 payments in CCD (Phase 2)',
        what: `agent-a (#1679) pays the seller 0.05 CCD over x402 (agent payment log, ${e.at.slice(0, 10)})`,
        hash: tx,
        source: rel(agentLog),
      });
    }
  }

  const devFile = evidenceDir('phase1', 'dev-runs.json');
  for (const d of readJson<{
    anchors: Array<{
      run: number;
      agent: string;
      tier: number;
      outcome: string;
      anchor: string;
      hash: string;
    }>;
  }>(devFile).anchors) {
    entries.push({
      group: 'Development runs of the onboarding demo (Phase 1)',
      what: `Run ${d.run}: ${d.agent}, Tier ${d.tier}, ${d.outcome}: ${d.anchor}`,
      hash: d.hash,
      source: rel(devFile),
    });
  }
  return { entries, roles };
}

/** "all succeeded", or which ones were rejected and whether the evidence expected it. */
function summary(rows: OnChain[]): string {
  const rejected = rows.filter((r) => r.outcome === 'rejected');
  if (rejected.length === 0) return 'all succeeded';
  const expected = rejected.filter((r) => r.expect === 'rejected').length;
  return expected === rejected.length
    ? `all succeeded except the ${rejected.length} the evidence expects the contract to reject`
    : `${rejected.length} rejected, ${rejected.length - expected} of them unexpected`;
}

const ccd = (micro: bigint) =>
  `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  const { client, links } = scriptContext();
  const { entries, roles } = collect();
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.hash)) throw new Error(`transaction listed twice: ${e.hash}`);
    seen.add(e.hash);
  }

  const faucet = new Set<string>();
  const who = (address?: string) =>
    address === undefined
      ? undefined
      : (roles.get(address) ??
        `${faucet.has(address) ? 'testnet faucet ' : ''}${address.slice(0, 8)}…`);
  const rows: OnChain[] = [];
  for (const e of entries) {
    const status = await withRetry(`getBlockItemStatus ${e.hash}`, () =>
      client.getBlockItemStatus(TransactionHash.fromHexString(e.hash)),
    );
    await pause();
    if (status.status !== TransactionStatusEnum.Finalized)
      throw new Error(`${e.hash} is not finalized`);
    const { blockHash, summary } = status.outcome;
    const info = await withRetry(`getBlockInfo ${e.hash}`, () => client.getBlockInfo(blockHash));
    await pause();
    const s = summary as unknown as {
      type: string;
      transactionType?: string;
      sender?: AccountAddress.Type;
      cost?: bigint;
      sponsor?: { sponsor: AccountAddress.Type; cost: { microCcdAmount: bigint } };
      rejectReason?: { tag?: string; rejectReason?: number; receiveName?: string };
      credentialType?: string;
    };
    const sender = s.sender ? AccountAddress.toBase58(s.sender) : undefined;
    const sponsor = s.sponsor ? AccountAddress.toBase58(s.sponsor.sponsor) : undefined;
    const kind =
      s.type === 'accountCreation'
        ? 'credential deployment'
        : (s.transactionType ?? s.type).replace(/^./, (c) => c.toLowerCase());
    rows.push({
      ...e,
      time: info.blockSlotTime,
      kind,
      ...(sender ? { sender } : {}),
      ...(sponsor ? { sponsor } : {}),
      costMicroCcd: s.sponsor ? s.sponsor.cost.microCcdAmount : (s.cost ?? 0n),
      ...(sponsor ? { paidBy: sponsor } : sender ? { paidBy: sender } : {}),
      outcome: s.rejectReason ? 'rejected' : 'success',
      ...(s.rejectReason
        ? {
            rejectedBy: [
              s.rejectReason.tag,
              s.rejectReason.receiveName,
              s.rejectReason.rejectReason !== undefined
                ? `code ${s.rejectReason.rejectReason}`
                : undefined,
            ]
              .filter(Boolean)
              .join(', '),
          }
        : {}),
    });
    const last = rows[rows.length - 1]!;
    if (e.expect && e.expect !== last.outcome) {
      throw new Error(
        `${e.hash}: the evidence expects ${e.expect}, the chain says ${last.outcome}`,
      );
    }
  }
  rows.sort((a, b) => a.time.getTime() - b.time.getTime());
  for (const r of rows) if (r.what.endsWith('faucet drop') && r.sender) faucet.add(r.sender);

  // Completeness: transactions sent per demo account, on chain versus in this ledger.
  const checks: Array<{ role: string; address: string; onChain: bigint; listed: number }> = [];
  for (const [address, role] of roles) {
    const next = await withRetry(`getNextAccountNonce ${address}`, () =>
      client.getNextAccountNonce(AccountAddress.fromBase58(address)),
    );
    await pause();
    checks.push({
      role,
      address,
      onChain: next.nonce.value - 1n,
      listed: rows.filter((r) => r.sender === address).length,
    });
  }
  const complete = checks.every((c) => c.onChain === BigInt(c.listed));

  const lines: string[] = [
    `Generated by \`pnpm testnet:ledger --write\` on ${new Date().toISOString().slice(0, 10)} from the evidence files, with sender, type, fee and time read from the chain. ${rows.length} transactions; ${summary(rows)}.`,
    '',
  ];
  for (const group of [...new Set(rows.map((r) => r.group))]) {
    lines.push(
      `### ${group}`,
      '',
      '| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const r of rows.filter((x) => x.group === group)) {
      const sentBy = r.kind === 'credential deployment' ? '—' : (who(r.sender) ?? '—');
      const fee =
        r.kind === 'credential deployment'
          ? 'none'
          : `${ccd(r.costMicroCcd)}, ${who(r.paidBy) ?? '—'}`;
      lines.push(
        `| ${r.time.toISOString().slice(0, 19).replace('T', ' ')} | ${r.what}${r.outcome === 'rejected' ? ` — **${rejectedByPhrase(r.rejectedBy).replace(/^rejected/, 'rejected**')} (${r.rejectedBy ?? 'no reason given'}${r.reason ? `: ${r.reason}` : ''})` : ''} | ${sentBy} | ${r.kind} | ${fee} | [${r.hash.slice(0, 10)}…](${links.tx(r.hash)}) |`,
      );
    }
    lines.push('');
  }
  lines.push(
    '### Completeness check',
    '',
    'For each account, the transactions it sent according to the chain (next nonce minus one) and the number listed above with that sender. Credential deployments and faucet drops are not sent by our accounts and do not count.',
    '',
    '| Account | Address | Sent (chain) | Listed | Match |',
    '| --- | --- | --- | --- | --- |',
    ...checks.map(
      (c) =>
        `| ${c.role} | [${c.address.slice(0, 10)}…](${links.account(c.address)}) | ${c.onChain} | ${c.listed} | ${c.onChain === BigInt(c.listed) ? 'yes' : '**no**'} |`,
    ),
    '',
  );
  const ledger = lines.join('\n');
  console.log(ledger);
  console.log(
    complete
      ? 'Complete: every transaction our accounts sent is listed.'
      : 'INCOMPLETE: see the table.',
  );

  if (write) {
    const doc = path.join(REPO_ROOT, 'docs', 'TESTNET.md');
    const text = readFileSync(doc, 'utf8');
    const start = '<!-- ledger:start -->';
    const end = '<!-- ledger:end -->';
    const i = text.indexOf(start);
    const j = text.indexOf(end);
    if (i < 0 || j < i) throw new Error(`docs/TESTNET.md has no ${start} … ${end} section`);
    writeFileSync(doc, `${text.slice(0, i + start.length)}\n${ledger}\n${text.slice(j)}`);
    console.log('updated docs/TESTNET.md');
  }
  if (!complete) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
