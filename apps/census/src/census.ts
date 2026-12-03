/**
 * The census: how many agents in the testnet Agent Registry (CIS-8004) would pass Tier 1 today,
 * judged only on what can be checked without the agent:
 *
 *   1. registry.active   the agent is Active in the registry (not revoked);
 *   2. wallet.registered the registry names an agentWallet for it;
 *   3. wallet.account    that wallet is an account on chain;
 *   4. badge.valid       Concordium's badge service says the badge is valid.
 *
 * The rest of Tier 1 (the wallet signs a one-time Desk challenge) needs the agent, so it is out
 * of scope, and the report says so. The checks run in this order and stop at the first failure,
 * so each agent costs as few requests to the public endpoints as possible. The check wording for
 * 1 and 4 is kya-core's, the same the Desk uses.
 */
import { badgeValidCheck, registryChecks } from '@kya-desk/kya-core';
import type { BadgeCheck, CheckResult, RegistryAgent } from '@kya-desk/kya-core';

export type CensusCheckId =
  'registry.active' | 'wallet.registered' | 'wallet.account' | 'badge.valid';
/** A check result with the census's own ids (wallet.account is not a Desk check). */
export type CensusCheck = Omit<CheckResult, 'id'> & { id: CensusCheckId };

export const CENSUS_CHECKS: readonly CensusCheckId[] = [
  'registry.active',
  'wallet.registered',
  'wallet.account',
  'badge.valid',
];

/** What the census reads. The CLI wraps each in a cache and a rate limit. */
export interface CensusSources {
  /** The agent with this token number, or undefined if there is none. */
  agentOf(n: bigint): Promise<RegistryAgent | undefined>;
  /** Whether this address is an account on chain. */
  accountExists(address: string): Promise<boolean>;
  /** The badge service's verdict for this agent. Undefined when the service could not answer. */
  badge(agent: RegistryAgent): Promise<BadgeCheck | undefined>;
}

export interface AgentResult {
  tokenNumber: string;
  agentId: string;
  status: RegistryAgent['status'];
  /** none: no agentWallet; owner: the owner's own account; separate: another account. */
  wallet: 'none' | 'owner' | 'separate';
  walletIsAccount?: boolean;
  badgeValid?: boolean;
  /** The badge service's checks that came back false, by name only. */
  badgeChecksFailed?: string[];
  passed: boolean;
  /** The first check that failed. Later checks did not run. */
  failedAt?: CensusCheckId;
  checks: CensusCheck[];
}

function walletKind(agent: RegistryAgent): AgentResult['wallet'] {
  if (!agent.agentWallet) return 'none';
  return agent.agentWallet === agent.ownerAccount ? 'owner' : 'separate';
}

function failedBadgeChecks(badge: BadgeCheck | undefined): string[] | undefined {
  const checks = (badge?.details as { checks?: Record<string, unknown> } | undefined)?.checks;
  if (!checks || typeof checks !== 'object') return undefined;
  return Object.entries(checks)
    .filter(([, v]) => v === false)
    .map(([k]) => k)
    .sort();
}

/** Runs the four checks on one agent, stopping at the first failure. */
export async function judgeAgent(
  n: bigint,
  agent: RegistryAgent,
  sources: CensusSources,
): Promise<AgentResult> {
  const base = {
    tokenNumber: n.toString(),
    agentId: agent.agentId,
    status: agent.status,
    wallet: walletKind(agent),
  };
  const checks: CensusCheck[] = [];
  const fail = (id: CensusCheckId, extra: Partial<AgentResult> = {}): AgentResult => ({
    ...base,
    ...extra,
    passed: false,
    failedAt: id,
    checks,
  });

  const active = registryChecks(agent.agentId, agent).find((c) => c.id === 'registry.active')!;
  checks.push(active as CensusCheck);
  if (!active.passed) return fail('registry.active');

  if (!agent.agentWallet) {
    checks.push({
      id: 'wallet.registered',
      passed: false,
      detail: 'The registry names no agentWallet for this agent.',
    });
    return fail('wallet.registered');
  }
  checks.push({
    id: 'wallet.registered',
    passed: true,
    detail: `The registered agent wallet is ${agent.agentWallet}.`,
  });

  const isAccount = await sources.accountExists(agent.agentWallet);
  checks.push({
    id: 'wallet.account',
    passed: isAccount,
    detail: isAccount
      ? 'The agent wallet is an account on chain.'
      : 'The agent wallet is not an account on chain.',
  });
  if (!isAccount) return fail('wallet.account', { walletIsAccount: false });

  const badge = await sources.badge(agent);
  const badgeCheck = badgeValidCheck(badge);
  checks.push(badgeCheck as CensusCheck);
  const badgeChecksFailed = failedBadgeChecks(badge);
  const extra = {
    walletIsAccount: true,
    ...(badge ? { badgeValid: badge.badgeValid } : {}),
    ...(badgeChecksFailed ? { badgeChecksFailed } : {}),
  };
  if (!badgeCheck.passed) return fail('badge.valid', extra);
  return { ...base, ...extra, passed: true, checks };
}

/**
 * The highest token number in use. Token numbers are assigned in sequence (CIS-8004), so an
 * exponential search followed by a binary search finds it, starting from a number known to exist.
 */
export async function findNewest(
  exists: (n: bigint) => Promise<boolean>,
  knownToExist = 0n,
): Promise<bigint> {
  let lo = knownToExist;
  if (!(await exists(lo))) {
    if (lo !== 0n) return findNewest(exists, 0n);
    lo = 1n;
    if (!(await exists(lo))) throw new Error('no agent at token number 0 or 1');
  }
  let step = 1n;
  let hi = lo + step;
  while (await exists(hi)) {
    lo = hi;
    step *= 2n;
    hi = lo + step;
  }
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (await exists(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export interface CensusSummary {
  registered: number;
  active: number;
  revoked: number;
  withWallet: number;
  walletIsOwner: number;
  walletSeparate: number;
  walletIsAccount: number;
  badgeValid: number;
  passTier1: number;
  /** For each check: how many agents failed there first. */
  stoppedAt: Record<CensusCheckId, number>;
  /** Among agents whose badge was checked and did not verify: how often each badge check failed. */
  badgeFailureReasons: Record<string, number>;
}

export function summarize(results: readonly AgentResult[]): CensusSummary {
  const count = (f: (r: AgentResult) => boolean) => results.filter(f).length;
  const stoppedAt = Object.fromEntries(
    CENSUS_CHECKS.map((id) => [id, count((r) => r.failedAt === id)]),
  ) as Record<CensusCheckId, number>;
  const badgeFailureReasons: Record<string, number> = {};
  for (const r of results) {
    if (r.failedAt !== 'badge.valid') continue;
    for (const name of r.badgeChecksFailed ?? ['(no checks reported)']) {
      badgeFailureReasons[name] = (badgeFailureReasons[name] ?? 0) + 1;
    }
  }
  return {
    registered: results.length,
    active: count((r) => r.status === 'active'),
    revoked: count((r) => r.status === 'revoked'),
    withWallet: count((r) => r.status === 'active' && r.wallet !== 'none'),
    walletIsOwner: count((r) => r.status === 'active' && r.wallet === 'owner'),
    walletSeparate: count((r) => r.status === 'active' && r.wallet === 'separate'),
    walletIsAccount: count((r) => r.walletIsAccount === true),
    badgeValid: count((r) => r.badgeValid === true),
    passTier1: count((r) => r.passed),
    stoppedAt,
    badgeFailureReasons: Object.fromEntries(
      Object.entries(badgeFailureReasons).sort(([, a], [, b]) => b - a),
    ),
  };
}
