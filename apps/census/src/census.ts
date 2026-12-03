/**
 * The census: how many agents in the testnet Agent Registry (CIS-8004) would pass Tier 1 today,
 * judged only on what can be checked without the agent.
 *
 * Every check the Desk also runs comes from the same kya-core function the Desk calls, so "would
 * pass" means what the Desk does:
 *
 *   1. registry.found, registry.active  registryChecks()          (as Desk.apply and Desk.complete)
 *   2. wallet.registered                walletRegisteredCheck()   the registry's agentWallet, or
 *                                       the owner account when none is set, as the Desk uses it
 *   3. wallet.account                   census only: the wallet is an account on chain. It stands
 *                                       in for wallet.challenge, which needs the agent to sign and
 *                                       can only pass for an account.
 *   4. badge.valid                      badgeValidCheck() on the badge service's answer for
 *                                       badgeOf(registry, agent), the Desk's badge address
 *
 * Not checked: wallet.challenge (needs the agent), wallet.notDenied (no agent from this census is
 * on the KYAJPY deny list) and selfServe.dailyCap (a Desk quota, not a property of the agent).
 * The checks run in this order and stop at the first failure, to keep requests to the public
 * endpoints few.
 *
 * A badge answer whose card_fetched check is false is asked again once, later and with a longer
 * timeout, because the card's host may only have been slow. The second answer counts.
 */
import {
  badgeValidCheck,
  registeredWallet,
  registryChecks,
  walletRegisteredCheck,
} from '@kya-desk/kya-core';
import type { BadgeCheck, CheckResult, RegistryAgent } from '@kya-desk/kya-core';

export type CensusCheckId =
  'registry.found' | 'registry.active' | 'wallet.registered' | 'wallet.account' | 'badge.valid';
/** A check result with the census's ids (wallet.account is not a Desk check). */
export type CensusCheck = Omit<CheckResult, 'id'> & { id: CensusCheckId };

export const CENSUS_CHECKS: readonly CensusCheckId[] = [
  'registry.found',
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
  /** The same, asked again later with a longer timeout. Used once, after card_fetched fails. */
  badgeRetry(agent: RegistryAgent): Promise<BadgeCheck | undefined>;
}

export interface AgentResult {
  tokenNumber: string;
  agentId: string;
  status: RegistryAgent['status'];
  /**
   * none: the registry names no agentWallet (the Desk then uses the owner account);
   * owner: the agentWallet is the owner's own account; dedicated: a separate account.
   */
  wallet: 'none' | 'owner' | 'dedicated';
  walletIsAccount?: boolean;
  badgeValid?: boolean;
  /** No answer from the badge service (counted as not valid, as the Desk does). */
  badgeUnreachable?: boolean;
  /** The badge service's checks that came back false, by name only. */
  badgeChecksFailed?: string[];
  /** card_fetched was false the first time and the badge was asked again. */
  cardFetchRetried?: boolean;
  passed: boolean;
  /** The first check that failed. Later checks did not run. */
  failedAt?: CensusCheckId;
  checks: CensusCheck[];
}

function walletKind(agent: RegistryAgent): AgentResult['wallet'] {
  if (!agent.agentWallet) return 'none';
  return agent.agentWallet === agent.ownerAccount ? 'owner' : 'dedicated';
}

function failedBadgeChecks(badge: BadgeCheck | undefined): string[] | undefined {
  const checks = (badge?.details as { checks?: Record<string, unknown> } | undefined)?.checks;
  if (!checks || typeof checks !== 'object') return undefined;
  return Object.entries(checks)
    .filter(([, v]) => v === false)
    .map(([k]) => k)
    .sort();
}

const cardNotFetched = (badge: BadgeCheck | undefined): boolean =>
  failedBadgeChecks(badge)?.includes('card_fetched') ?? false;

/** Runs the checks on one agent, stopping at the first failure. */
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

  for (const c of registryChecks(agent.agentId, agent)) {
    checks.push(c as CensusCheck);
    if (!c.passed) return fail(c.id as CensusCheckId);
  }

  const walletCheck = walletRegisteredCheck(agent);
  checks.push(walletCheck as CensusCheck);
  if (!walletCheck.passed) return fail('wallet.registered');
  const wallet = registeredWallet(agent);

  const isAccount = await sources.accountExists(wallet);
  checks.push({
    id: 'wallet.account',
    passed: isAccount,
    detail: isAccount
      ? 'The agent wallet is an account on chain, so it could sign the Desk challenge.'
      : 'The agent wallet is not an account on chain, so it cannot sign the Desk challenge.',
  });
  if (!isAccount) return fail('wallet.account', { walletIsAccount: false });

  let badge = await sources.badge(agent);
  let cardFetchRetried = false;
  if (cardNotFetched(badge)) {
    cardFetchRetried = true;
    badge = (await sources.badgeRetry(agent)) ?? badge;
  }
  const badgeCheck = badgeValidCheck(badge);
  checks.push(badgeCheck as CensusCheck);
  const badgeChecksFailed = failedBadgeChecks(badge);
  const extra: Partial<AgentResult> = {
    walletIsAccount: true,
    ...(badge ? { badgeValid: badge.badgeValid } : { badgeUnreachable: true }),
    ...(badgeChecksFailed?.length ? { badgeChecksFailed } : {}),
    ...(cardFetchRetried ? { cardFetchRetried } : {}),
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
  /** Active agents by the wallet the registry names. */
  walletNone: number;
  walletIsOwner: number;
  walletDedicated: number;
  walletIsAccount: number;
  badgeValid: number;
  passTier1: number;
  /** Of those that pass: how many have a dedicated wallet, not the owner's own account. */
  passWithDedicatedWallet: number;
  /** For each check: how many agents failed there first. */
  stoppedAt: Record<CensusCheckId, number>;
  /** card_fetched false on the first answer: asked again, and how many then fetched the card. */
  cardFetch: { retried: number; recovered: number; stillFailing: number };
  /** No answer from the badge service, even after retries. Counted as not valid. */
  badgeUnreachable: number;
  /** Among agents whose badge did not verify: how often each badge check failed. */
  badgeFailureReasons: Record<string, number>;
}

export function summarize(results: readonly AgentResult[]): CensusSummary {
  const count = (f: (r: AgentResult) => boolean) => results.filter(f).length;
  const active = (r: AgentResult) => r.status === 'active';
  const stoppedAt = Object.fromEntries(
    CENSUS_CHECKS.map((id) => [id, count((r) => r.failedAt === id)]),
  ) as Record<CensusCheckId, number>;
  const badgeFailureReasons: Record<string, number> = {};
  for (const r of results) {
    if (r.failedAt !== 'badge.valid') continue;
    const names = r.badgeUnreachable
      ? ['(no answer)']
      : (r.badgeChecksFailed ?? ['(no checks reported)']);
    for (const name of names) badgeFailureReasons[name] = (badgeFailureReasons[name] ?? 0) + 1;
  }
  const retried = count((r) => r.cardFetchRetried === true);
  const stillFailing = count(
    (r) => r.cardFetchRetried === true && (r.badgeChecksFailed ?? []).includes('card_fetched'),
  );
  return {
    registered: results.length,
    active: count(active),
    revoked: count((r) => r.status === 'revoked'),
    walletNone: count((r) => active(r) && r.wallet === 'none'),
    walletIsOwner: count((r) => active(r) && r.wallet === 'owner'),
    walletDedicated: count((r) => active(r) && r.wallet === 'dedicated'),
    walletIsAccount: count((r) => r.walletIsAccount === true),
    badgeValid: count((r) => r.badgeValid === true),
    passTier1: count((r) => r.passed),
    passWithDedicatedWallet: count((r) => r.passed && r.wallet === 'dedicated'),
    stoppedAt,
    cardFetch: { retried, recovered: retried - stillFailing, stillFailing },
    badgeUnreachable: count((r) => r.badgeUnreachable === true),
    badgeFailureReasons: Object.fromEntries(
      Object.entries(badgeFailureReasons).sort(([, a], [, b]) => b - a),
    ),
  };
}
