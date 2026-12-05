/**
 * KYA tiers: which checks each tier needs, how check results become a decision, what an approval
 * allows, and the load arithmetic. Pure functions: the Desk gathers the results (registry, badge,
 * wallet challenge, owner or business proof, mandate) and these rules decide.
 *
 *   Tier 1, registered agent: active in the registry, badge valid, the registered wallet signs a
 *           one-time Desk challenge, the wallet is not on the deny list, the self-serve cap.
 *   Tier 2, verified owner:  Tier 1 + the owner's ID proof bound to this agent and challenge + an
 *           owner-signed mandate. Limits come from the mandate, within the tier's bounds.
 *   Tier 3, business:        Tier 1 + the owner account's business identity reveals its legal name.
 *           Receive only: the Desk never loads it.
 */
import { agentLabel } from './agent-number.js';
import { formatYen } from './amount.js';
import type { KyaConfig } from './config.js';
import type { MandateTerms } from './mandate.js';
import type {
  Address,
  AgentId,
  BadgeCheck,
  CheckId,
  CheckResult,
  IsoTime,
  RegistryAgent,
  Tier,
} from './types.js';
import { canonicalize } from './util/jcs.js';

export const TIER1_CHECKS: readonly CheckId[] = [
  'registry.found',
  'registry.active',
  'badge.valid',
  'wallet.registered',
  'wallet.challenge',
  'wallet.notDenied',
  'selfServe.dailyCap',
];

export const TIER_CHECKS: Readonly<Record<Tier, readonly CheckId[]>> = {
  1: TIER1_CHECKS,
  2: [
    ...TIER1_CHECKS,
    'owner.proof',
    'owner.binding',
    'owner.age',
    'owner.residence',
    'mandate.signature',
    'mandate.matches',
    'mandate.limits',
    'mandate.notExpired',
    'wallet.dedicated',
  ],
  3: [...TIER1_CHECKS, 'owner.proof', 'owner.binding', 'business.identity', 'business.legalName'],
};

export interface TierDecision {
  outcome: 'approved' | 'rejected';
  /** Every required check in order (a missing one counts as failed), then any extra results. */
  checks: CheckResult[];
  failed: CheckResult[];
}

/** Approved only when every required check ran and passed, and no other result failed. */
export function decideTier(tier: Tier, results: readonly CheckResult[]): TierDecision {
  const required = TIER_CHECKS[tier];
  const checks: CheckResult[] = required.flatMap((id) => {
    const found = results.filter((r) => r.id === id);
    return found.length > 0 ? found : [{ id, passed: false, detail: 'This check did not run.' }];
  });
  checks.push(...results.filter((r) => !required.includes(r.id)));
  const failed = checks.filter((c) => !c.passed);
  return { outcome: failed.length === 0 ? 'approved' : 'rejected', checks, failed };
}

// ---------------------------------------------------------------------------------------------
// Tier 1 check results
// ---------------------------------------------------------------------------------------------

export function registryChecks(
  agentId: AgentId,
  agent: RegistryAgent | undefined,
  ref?: string,
): CheckResult[] {
  const withRef = (c: CheckResult): CheckResult => (ref ? { ...c, ref } : c);
  if (!agent) {
    return [
      withRef({
        id: 'registry.found',
        passed: false,
        detail: `Agent ${agentLabel(agentId)} is not in the CIS-8004 registry.`,
      }),
      {
        id: 'registry.active',
        passed: false,
        detail: 'Not evaluated: the agent is not registered.',
      },
    ];
  }
  return [
    withRef({
      id: 'registry.found',
      passed: true,
      detail: `Agent ${agentLabel(agentId)} is in the CIS-8004 registry, owned by ${agent.ownerAccount}.`,
    }),
    withRef(
      agent.status === 'active'
        ? { id: 'registry.active', passed: true, detail: 'The agent is active in the registry.' }
        : {
            id: 'registry.active',
            passed: false,
            detail: `The agent was revoked${agent.revokedAt ? ` at ${agent.revokedAt}` : ''}${agent.revocationReason ? ` (${agent.revocationReason})` : ''}.`,
          },
    ),
  ];
}

export function badgeValidCheck(badge: BadgeCheck | undefined, url?: string): CheckResult {
  const ref = url ? { ref: url } : {};
  if (!badge) {
    return {
      id: 'badge.valid',
      passed: false,
      detail: 'The badge service could not be reached.',
      ...ref,
    };
  }
  return badge.badgeValid
    ? {
        id: 'badge.valid',
        passed: true,
        detail: `"Verified by Concordium" badge is valid (checked ${badge.checkedAt}).`,
        ...ref,
      }
    : {
        id: 'badge.valid',
        passed: false,
        detail: 'The "Verified by Concordium" badge does not verify.',
        ...ref,
      };
}

/**
 * The wallet the registry names for the agent, if any. CIS-8004's `register` sets it to the
 * sender; a transfer of the agent token clears it until the new owner calls setAgentWallet.
 * There is no stand-in: an agent without one fails wallet.registered.
 */
export const registeredWallet = (agent: RegistryAgent): Address | undefined => agent.agentWallet;

export function walletRegisteredCheck(
  agent: RegistryAgent | undefined,
  claimedWallet?: Address,
): CheckResult {
  if (!agent)
    return {
      id: 'wallet.registered',
      passed: false,
      detail: 'Not evaluated: the agent is not registered.',
    };
  const wallet = registeredWallet(agent);
  if (wallet === undefined) {
    return {
      id: 'wallet.registered',
      passed: false,
      detail: `Agent ${agentLabel(agent.agentId)} has no registered agent wallet. CIS-8004 clears it when the agent token is transferred; the owner sets one with setAgentWallet.`,
    };
  }
  if (claimedWallet !== undefined && claimedWallet !== wallet) {
    return {
      id: 'wallet.registered',
      passed: false,
      detail: `The applying wallet ${claimedWallet} is not the registered agent wallet ${wallet}.`,
    };
  }
  return {
    id: 'wallet.registered',
    passed: true,
    detail: `The registered agent wallet is ${wallet}.`,
  };
}

/** `list` names the deny list the rail reads, e.g. the CIS-2 contract token's. */
export function notDeniedCheck(
  wallet: Address,
  denied: boolean,
  list = 'the KYAJPY deny list',
): CheckResult {
  return denied
    ? { id: 'wallet.notDenied', passed: false, detail: `${wallet} is on ${list}.` }
    : { id: 'wallet.notDenied', passed: true, detail: `${wallet} is not on ${list}.` };
}

/**
 * Is the agent wallet a dedicated account, not the owner's own? A Tier 2 cap only bounds what
 * the Desk loads; it means something when the wallet holds only what the Desk loads, so Tier 2
 * requires a dedicated wallet. For other tiers the result passes and only records the fact.
 */
export function dedicatedWalletCheck(
  wallet: Address,
  ownerAccount: Address | undefined,
  required: boolean,
): CheckResult {
  if (ownerAccount === undefined || wallet !== ownerAccount) {
    return {
      id: 'wallet.dedicated',
      passed: true,
      detail: `The agent wallet ${wallet} is not the owner's account.`,
    };
  }
  return required
    ? {
        id: 'wallet.dedicated',
        passed: false,
        detail: `The agent wallet ${wallet} is the owner's own account; Tier 2 needs a dedicated agent wallet that holds only what the Desk loads.`,
      }
    : {
        id: 'wallet.dedicated',
        passed: true,
        detail: `Noted: the agent wallet ${wallet} is the owner's own account, so it may hold funds the Desk did not load.`,
      };
}

/** `timeZone`: the zone the day is counted in (config.dayTimeZone), named in the detail. */
export function dailyCapCheck(
  approvedToday: number,
  maxPerDay: number,
  timeZone?: string,
): CheckResult {
  const today = timeZone ? `today (${timeZone})` : 'today';
  return approvedToday < maxPerDay
    ? {
        id: 'selfServe.dailyCap',
        passed: true,
        detail: `${approvedToday} of ${maxPerDay} new agents approved ${today}.`,
      }
    : {
        id: 'selfServe.dailyCap',
        passed: false,
        detail: `The limit of ${maxPerDay} new agents a day is reached; try again tomorrow${timeZone ? ` (${timeZone})` : ''}.`,
      };
}

// ---------------------------------------------------------------------------------------------
// The one-time wallet challenge
// ---------------------------------------------------------------------------------------------

export interface DeskChallenge {
  agentId: AgentId;
  agentWallet: Address;
  /** 32 random bytes, hex. Also the input to the owner proof binding. */
  deskNonce: string;
  expiresAt: IsoTime;
}

/** The exact text the agent wallet signs (account message scheme): JCS with a type tag. */
export function challengeMessage(c: DeskChallenge): string {
  return canonicalize({
    type: 'kya-desk-challenge/v1',
    agentId: c.agentId,
    agentWallet: c.agentWallet,
    deskNonce: c.deskNonce,
    expiresAt: c.expiresAt,
  });
}

export type ChallengeState = 'open' | 'used' | 'expired' | 'unknown';

export function walletChallengeCheck(
  state: ChallengeState,
  signature: { ok: true } | { ok: false; reason: string },
  wallet: Address,
): CheckResult {
  const fail = (detail: string): CheckResult => ({ id: 'wallet.challenge', passed: false, detail });
  if (state === 'unknown') return fail('No open challenge for this agent; call /kya/apply first.');
  if (state === 'used')
    return fail('This challenge has already been used; a challenge is accepted once.');
  if (state === 'expired') return fail('This challenge has expired; call /kya/apply again.');
  return signature.ok
    ? {
        id: 'wallet.challenge',
        passed: true,
        detail: `The registered wallet ${wallet} signed the one-time challenge.`,
      }
    : fail(`The registered wallet ${wallet} did not sign this challenge: ${signature.reason}.`);
}

// ---------------------------------------------------------------------------------------------
// What an approval allows, and loads
// ---------------------------------------------------------------------------------------------

export interface ApprovedLimits {
  balanceCap: bigint;
  /** Undefined: no daily cap beyond the balance cap. */
  dailyLoad?: bigint;
  expiresAt: Date;
  /** Loaded right after approval. 0 for Tier 3. */
  firstLoad: bigint;
}

export function approvedLimits(
  tier: Tier,
  config: KyaConfig,
  now: Date,
  mandate?: MandateTerms,
): ApprovedLimits {
  const at = (ms: number) => new Date(now.getTime() + ms);
  switch (tier) {
    case 1: {
      const t = config.tiers.tier1;
      const cap = t.balanceCap;
      const first = config.selfServe.firstLoad < cap ? config.selfServe.firstLoad : cap;
      return { balanceCap: cap, expiresAt: at(t.maxValidityMs), firstLoad: first };
    }
    case 2: {
      if (!mandate) throw new Error('Tier 2 limits come from the mandate');
      const t = config.tiers.tier2;
      const latest = at(t.maxValidityMs);
      const cap = mandate.balanceCap < t.balanceCap ? mandate.balanceCap : t.balanceCap;
      const daily = mandate.dailyLoad < t.dailyLoad ? mandate.dailyLoad : t.dailyLoad;
      return {
        balanceCap: cap,
        dailyLoad: daily,
        expiresAt: mandate.expiresAt < latest ? mandate.expiresAt : latest,
        firstLoad: daily < cap ? daily : cap,
      };
    }
    case 3:
      return { balanceCap: 0n, expiresAt: at(config.tiers.tier3.maxValidityMs), firstLoad: 0n };
  }
}

export type LoadPlan = { ok: true; amount: bigint } | { ok: false; reason: string };

/** A load is allowed only if the new balance stays within the cap and today's loads within the daily load. */
export function planLoad(input: {
  requested: bigint;
  balance: bigint;
  balanceCap: bigint;
  loadedToday: bigint;
  dailyLoad?: bigint;
  decimals?: number;
}): LoadPlan {
  const y = (v: bigint) => formatYen(v, input.decimals);
  if (input.requested <= 0n) return { ok: false, reason: 'the load amount must be positive' };
  if (input.balance + input.requested > input.balanceCap) {
    return {
      ok: false,
      reason: `the balance would be ${y(input.balance + input.requested)}, above the cap of ${y(input.balanceCap)}`,
    };
  }
  if (input.dailyLoad !== undefined && input.loadedToday + input.requested > input.dailyLoad) {
    return {
      ok: false,
      reason: `today's loads would be ${y(input.loadedToday + input.requested)}, above the daily load of ${y(input.dailyLoad)}`,
    };
  }
  return { ok: true, amount: input.requested };
}
