/**
 * The Tier 1 checks that need nothing from the agent, in the Desk's order:
 *
 *   1. registry.found, registry.active   registryChecks()
 *   2. wallet.registered                 walletRegisteredCheck(): the registry must name an
 *                                        agentWallet; there is no owner-account stand-in
 *   3. badge.valid                       the badge service's answer, asked once more after 3 s
 *                                        with a 45 s timeout when the card could not be fetched
 *
 * Desk.complete() and the census both call this, so they always give the same answer. The checks
 * that need the agent (wallet.challenge) or the Desk's state (wallet.notDenied,
 * selfServe.dailyCap) stay in the Desk.
 */
import {
  badgeValidCheck,
  registeredWallet,
  registryChecks,
  walletRegisteredCheck,
} from './tiers.js';
import type { Address, AgentId, BadgeCheck, CheckId, CheckResult, RegistryAgent } from './types.js';

/** The second ask after card_fetched fails: 3 s later, with 45 s for the answer instead of 15 s. */
export const CARD_FETCH_RETRY = { pauseMs: 3_000, timeoutMs: 45_000 } as const;

export interface AgentCheckSources {
  /** Asks the badge service about this agent. Throws when the service does not answer. */
  checkBadge(agentId: AgentId, opts: { timeoutMs?: number }): Promise<BadgeCheck>;
  /** The badge service URL for this agent, kept as the check's reference. */
  badgeUrl?(agentId: AgentId): string;
  /** For tests; defaults to a real pause. */
  sleep?(ms: number): Promise<void>;
}

export interface AgentCheckOptions {
  /** The wallet the applicant claims; it must be the registered one. */
  claimedWallet?: Address;
  /** Stop at the first failed check (the census, to keep requests few). The Desk runs all. */
  stopAtFirstFailure?: boolean;
  /**
   * Runs after the wallet check, before the badge is asked. Returning false stops the checks
   * there (the census's own on-chain account check).
   */
  beforeBadge?(wallet: Address): Promise<boolean>;
}

export interface AgentCheckResult {
  checks: CheckResult[];
  /** The wallet the checks used, when the agent is registered. */
  wallet?: Address;
  /** The badge service's answer that counted (the second one after a retry). */
  badge?: BadgeCheck;
  /** card_fetched was false the first time and the badge was asked again. */
  cardFetchRetried: boolean;
  /** The first check that failed. With stopAtFirstFailure, later checks did not run. */
  failedAt?: CheckId;
  /** beforeBadge returned false. */
  stoppedBeforeBadge?: boolean;
}

/** The badge service's own checks that came back false, by name. */
export function failedBadgeChecks(badge: BadgeCheck | undefined): string[] | undefined {
  const checks = (badge?.details as { checks?: Record<string, unknown> } | undefined)?.checks;
  if (!checks || typeof checks !== 'object') return undefined;
  return Object.entries(checks)
    .filter(([, v]) => v === false)
    .map(([k]) => k)
    .sort();
}

const cardNotFetched = (badge: BadgeCheck | undefined): boolean =>
  failedBadgeChecks(badge)?.includes('card_fetched') ?? false;

/** Asks for the badge; asks once more, later and more patiently, if the card was not fetched. */
export async function checkBadgeWithRetry(
  agentId: AgentId,
  sources: AgentCheckSources,
): Promise<{ badge?: BadgeCheck; cardFetchRetried: boolean }> {
  const ask = async (opts: { timeoutMs?: number }) => {
    try {
      return await sources.checkBadge(agentId, opts);
    } catch {
      return undefined;
    }
  };
  const first = await ask({});
  if (!cardNotFetched(first))
    return { ...(first ? { badge: first } : {}), cardFetchRetried: false };
  await (sources.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(
    CARD_FETCH_RETRY.pauseMs,
  );
  const second = (await ask({ timeoutMs: CARD_FETCH_RETRY.timeoutMs })) ?? first;
  return { ...(second ? { badge: second } : {}), cardFetchRetried: true };
}

export async function agentTier1Checks(
  agentId: AgentId,
  agent: RegistryAgent | undefined,
  sources: AgentCheckSources,
  opts: AgentCheckOptions = {},
): Promise<AgentCheckResult> {
  const checks: CheckResult[] = [];
  const result = (extra: Partial<AgentCheckResult> = {}): AgentCheckResult => {
    const failed = checks.find((c) => !c.passed);
    return {
      checks,
      cardFetchRetried: false,
      ...(agent?.agentWallet ? { wallet: agent.agentWallet } : {}),
      ...(failed ? { failedAt: failed.id } : {}),
      ...extra,
    };
  };
  const stop = () => opts.stopAtFirstFailure === true && checks.some((c) => !c.passed);

  checks.push(...registryChecks(agentId, agent));
  if (stop()) return result();
  checks.push(walletRegisteredCheck(agent, opts.claimedWallet));
  if (stop()) return result();

  const wallet = agent ? registeredWallet(agent) : undefined;
  if (wallet && opts.beforeBadge && !(await opts.beforeBadge(wallet))) {
    return result({ stoppedBeforeBadge: true });
  }

  const { badge, cardFetchRetried } = await checkBadgeWithRetry(agentId, sources);
  checks.push(badgeValidCheck(badge, sources.badgeUrl?.(agentId)));
  return result({ ...(badge ? { badge } : {}), cardFetchRetried });
}
