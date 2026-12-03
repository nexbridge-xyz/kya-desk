/**
 * Phase 0: reads three existing agents from the testnet Agent Registry (CIS-8004) and checks
 * their "Verified by Concordium" badge through Concordium's hosted badge API. Uses no keys.
 *
 * - Token ids are sequential u64 (CIS-8004 spec); the newest id is found by exponential and
 *   binary search over the contract's `agentOf` view.
 * - The badge API is keyed on the agent's CIS-2 token address in Base58Check
 *   (web-sdk `tokenAddressToBase58`), not on the numeric id.
 * Output: evidence/local/registry-sample.json (git-ignored: it holds third-party agent data)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tokenAddressToBase58 } from '@concordium/web-sdk';
import { RegistryReader, createGrpcClient, loadConfig } from '@kya-desk/kya-core';
import type { RegistryAgent } from '@kya-desk/kya-core';
import { evidenceDir, loadDotEnv, politePause } from '../lib/env.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);
const reader = RegistryReader.fromIndex(
  client,
  config.registry.contract.index,
  config.registry.contract.subindex,
);

const idHex = (n: bigint): string => RegistryReader.tokenIdFromNumber(n);

async function exists(n: bigint): Promise<boolean> {
  await politePause(500);
  return (await reader.agentOf(idHex(n))) !== undefined;
}

async function findNewestId(): Promise<bigint> {
  let lo = (await exists(0n)) ? 0n : 1n;
  if (!(await exists(lo))) throw new Error('no agent at token id 0 or 1');
  let hi = 1n;
  while (await exists(hi)) {
    lo = hi;
    hi *= 2n;
  }
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (await exists(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

interface BadgeResult {
  url: string;
  httpStatus: number;
  body: Record<string, unknown> | string;
}

async function checkBadge(agent: RegistryAgent): Promise<{ badge: string; result: BadgeResult }> {
  const badge = tokenAddressToBase58({
    contract: reader.contract,
    id: agent.agentId,
  });
  const url = `${config.registry.serviceUrl}/v1/check-badge/${badge}?network=testnet`;
  await politePause(700);
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const text = await res.text();
  let body: Record<string, unknown> | string = text;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // keep the raw text
  }
  return { badge, result: { url, httpStatus: res.status, body } };
}

async function main(): Promise<void> {
  const newest = await findNewestId();
  console.log(`Newest agent token id on <${config.registry.contract.index},0>: ${newest}`);

  // Walk back from the newest id and pick three different shapes of agent:
  // one with a separate agent wallet, one other active agent, and one revoked agent if any.
  const seen: RegistryAgent[] = [];
  let withWallet: RegistryAgent | undefined;
  let otherActive: RegistryAgent | undefined;
  let revoked: RegistryAgent | undefined;
  for (let n = newest; n >= 0n && newest - n < 120n; n--) {
    await politePause(500);
    const a = await reader.agentOf(idHex(n));
    if (!a) continue;
    seen.push(a);
    if (a.status === 'revoked') revoked ??= a;
    else if (a.agentUri && a.agentWallet && a.agentWallet !== a.ownerAccount) withWallet ??= a;
    else if (a.agentUri) otherActive ??= a;
    if (withWallet && otherActive && revoked) break;
  }
  const picked = [withWallet, otherActive, revoked].filter(
    (a): a is RegistryAgent => a !== undefined,
  );
  for (const a of seen) {
    if (picked.length >= 3) break;
    if (!picked.includes(a)) picked.push(a);
  }

  const results = [];
  for (const agent of picked) {
    const { badge, result } = await checkBadge(agent);
    const body = typeof result.body === 'object' ? result.body : {};
    console.log(
      `#${RegistryReader.tokenIdToNumber(agent.agentId)} status=${agent.status} wallet=${agent.agentWallet ? (agent.agentWallet === agent.ownerAccount ? 'owner' : 'separate') : 'none'} uri=${agent.agentUri ? 'yes' : 'no'} -> badge ${badge}: HTTP ${result.httpStatus}, badge_valid=${String(body.badge_valid)}`,
    );
    results.push({
      tokenNumber: RegistryReader.tokenIdToNumber(agent.agentId).toString(),
      onChain: agent,
      badge,
      badgeCheck: result,
    });
  }

  const dir = evidenceDir('local');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    `${dir}/registry-sample.json`,
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        contract: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
        newestTokenId: newest.toString(),
        scanned: seen.length,
        scannedRevoked: seen.filter((a) => a.status === 'revoked').length,
        agents: results,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `Scanned ${seen.length} recent agents (${seen.filter((a) => a.status === 'revoked').length} revoked). Written to ${dir}/registry-sample.json`,
  );
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
