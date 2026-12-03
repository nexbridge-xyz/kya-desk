/**
 * Live check of the owner proof (Tier 2) and the business proof (Tier 3) on testnet, with
 * Concordium Verify and Access (SDK V1 types).
 *
 *   pnpm owner:proof            agent-a (owner proof) and the seller (business proof)
 *   pnpm owner:proof agent-a    one of them
 *
 * For each agent:
 *   1. Desk: read the agent from the registry, make a one-time desk nonce and the binding
 *      sha256(tag | agentId | agentWallet | deskNonce), build the request and anchor it with
 *      desk-ops (RegisterData; the anchor holds a hash only).
 *   2. Owner: a stand-in wallet (scripts/src/owner-wallet) answers from the demo identity.
 *   3. Desk: verify every step. On a pass, keep the full audit record in the private Desk data
 *      directory and anchor only its hash.
 *   4. Two refusals on the same presentation: checked for another agent, and against another
 *      owner account.
 * Writes evidence/phase1/owner-proofs.json. Prints no secrets.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  anchorAuditRecord,
  auditRecordOf,
  identityPolicy,
  loadAccountKey,
  proofBinding,
  proofRequestParts,
  randomNonce,
  anchorProofRequest,
  serializeAuditRecord,
  verifyProof,
} from '@kya-desk/kya-core';
import type { CheckResult, ProofKind, TxRef } from '@kya-desk/kya-core';
import { deskDataDir, evidenceDir } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';
import { scriptContext } from '../lib/context.js';
import { answerProofRequest } from '../owner-wallet/prove.js';
import type { OwnerWalletAccount } from '../owner-wallet/prove.js';

interface RegisteredAgent {
  role: string;
  tokenId: string;
  tokenNumber: string;
  ownerAccount: string;
  agentWallet: string;
}

interface ProofSpec {
  role: 'agent-a' | 'seller';
  kind: ProofKind;
  tier: 2 | 3;
  /** The owner's side: which demo identity and account answer. */
  owner: OwnerWalletAccount;
}

const SPECS: ProofSpec[] = [
  { role: 'agent-a', kind: 'owner', tier: 2, owner: { identity: 'owner-a', credNumber: 0 } },
  { role: 'seller', kind: 'business', tier: 3, owner: { identity: 'seller', credNumber: 0 } },
];

const json = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);

/** A JSON round trip, as if the value crossed HTTP between the Desk and the wallet. */
const overTheWire = <T>(value: T): T => JSON.parse(json(value)) as T;

function printChecks(checks: CheckResult[]): void {
  for (const c of checks) console.log(`    ${c.passed ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`);
}

async function main(): Promise<void> {
  const only = process.argv[2];
  const { config, client, links, reader } = scriptContext();
  const policy = identityPolicy(config);
  const deskOps = loadAccountKey(keyExportPath('desk-ops'));
  const registered = (
    JSON.parse(readFileSync(evidenceDir('phase1', 'agents.json'), 'utf8')) as {
      agents: RegisteredAgent[];
    }
  ).agents;

  const results: unknown[] = [];
  for (const spec of SPECS.filter((s) => !only || s.role === only)) {
    const agent = registered.find((a) => a.role === spec.role);
    if (!agent) throw new Error(`${spec.role} is not registered yet; run pnpm agents:register`);
    console.log(
      `\n[${spec.role}] agent #${agent.tokenNumber}, ${spec.kind} proof (Tier ${spec.tier})`,
    );

    // 1. Desk: the registry is the source of truth for owner and wallet.
    const onChain = await reader.agentOf(agent.tokenId);
    if (!onChain || onChain.status !== 'active')
      throw new Error(`${spec.role} is not active in the registry`);
    const agentWallet = onChain.agentWallet ?? onChain.ownerAccount;
    const deskNonce = randomNonce();
    const binding = proofBinding(agent.tokenId, agentWallet, deskNonce);
    const applicationId = `app-${randomNonce(8)}`;
    const parts = proofRequestParts(
      {
        kind: spec.kind,
        binding,
        applicationId,
        purpose: `Owner check for agent #${agent.tokenNumber} (wallet ${agentWallet})`,
      },
      policy,
    );
    const { request, tx: requestAnchorTx } = await anchorProofRequest(
      client,
      links,
      deskOps,
      parts,
    );
    console.log(`  request anchored by desk-ops: ${requestAnchorTx.explorerUrl}`);

    // 2. Owner's side (stand-in wallet).
    const started = Date.now();
    const presentation = overTheWire(
      await answerProofRequest(client, spec.owner, overTheWire(request.toJSON())),
    );
    const proofMs = Date.now() - started;
    console.log(`  owner's wallet built the presentation in ${proofMs} ms`);

    // 3. Desk: verify.
    const expectation = { kind: spec.kind, ownerAccount: onChain.ownerAccount, binding, policy };
    const verification = await verifyProof(client, links, request, presentation, expectation);
    printChecks(verification.checks);

    let audit: { id: string; sha256: string; anchorTx: TxRef; keptAt: string } | undefined;
    if (verification.passed) {
      const id = `${agent.tokenId}-${applicationId}`;
      const record = auditRecordOf(id, request, presentation);
      const anchored = await anchorAuditRecord(client, links, deskOps, record);
      const dir = deskDataDir('audit-records');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(dir, `${id}.json`), serializeAuditRecord(record) + '\n', {
        mode: 0o600,
      });
      audit = {
        id,
        sha256: anchored.recordHash,
        anchorTx: anchored.tx,
        keptAt: 'the Desk private data directory (not in this repository)',
      };
      console.log(`  audit record hash anchored by desk-ops: ${anchored.tx.explorerUrl}`);
    }

    // 4. Refusals on the same presentation.
    const other = registered.find((a) => a.role !== spec.role)!;
    const otherBinding = proofBinding(other.tokenId, other.agentWallet, deskNonce);
    const replayBinding = proofBinding(agent.tokenId, agentWallet, randomNonce());
    const refusals = [
      {
        attack: `proof checked for another agent (#${other.tokenNumber})`,
        expect: { ...expectation, binding: otherBinding },
      },
      {
        attack: 'proof replayed against a new challenge',
        expect: { ...expectation, binding: replayBinding },
      },
      {
        attack: 'proof checked against another owner account',
        expect: { ...expectation, ownerAccount: other.ownerAccount },
      },
    ];
    const redTeam = [];
    for (const r of refusals) {
      const outcome = await verifyProof(client, links, request, presentation, r.expect);
      const binding = outcome.checks.find((c) => c.id === 'owner.binding')!;
      const refused = !outcome.passed && !binding.passed;
      console.log(`  ${refused ? 'REFUSED' : 'NOT REFUSED'} ${r.attack}: ${binding.detail}`);
      redTeam.push({ attack: r.attack, refused, check: binding });
    }

    results.push({
      agent: spec.role,
      agentId: agent.tokenId,
      tokenNumber: agent.tokenNumber,
      tier: spec.tier,
      kind: spec.kind,
      ownerAccount: onChain.ownerAccount,
      agentWallet,
      deskNonce,
      binding,
      request: request.toJSON(),
      requestAnchorTx,
      proofMs,
      verification: {
        passed: verification.passed,
        checks: verification.checks,
        credential: verification.credential,
        revealed: verification.revealed,
      },
      auditRecord: audit,
      redTeam,
    });
  }

  const file = evidenceDir('phase1', 'owner-proofs.json');
  writeFileSync(
    file,
    json({
      network: config.network,
      note: 'Verify and Access proofs made on the owner side (a stand-in wallet built from a demo identity) and verified by the Desk. Every identity attribute is invented for testnet. The request and audit anchors hold hashes only. Full audit records stay in the Desk private data directory.',
      updatedAt: new Date().toISOString(),
      results,
    }) + '\n',
  );
  console.log(`\nwrote ${path.relative(process.cwd(), file)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
