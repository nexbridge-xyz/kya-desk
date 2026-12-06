/** Which agents demo:onboard knows, and where it writes. Pure, so it is tested without a Desk. */

export interface DrillAgentSpec {
  number: number;
  agentId: string;
  walletKey: string;
  ownerKey: string;
  /** Key in the onboarding file's steps (agentB is the 12/5 file's name, kept as it was). */
  stepKey: string;
}

/** owner-b's drill agents, onboarded at Tier 2 (docs/TESTNET.md, Agents in the registry). */
export const DRILL_AGENTS: Readonly<Record<string, DrillAgentSpec>> = {
  drill: {
    number: 1751,
    agentId: 'd706000000000000',
    walletKey: 'agent-b',
    ownerKey: 'owner-b',
    stepKey: 'agentB',
  },
  'agent-e': {
    number: 1766,
    agentId: 'e606000000000000',
    walletKey: 'agent-e',
    ownerKey: 'owner-b',
    stepKey: 'agentE',
  },
};

export const ONBOARD_AGENTS: readonly string[] = ['buyer', 'seller', ...Object.keys(DRILL_AGENTS)];

/**
 * What a run does. Without --agents: the buyer and the seller, then the three refusal demos.
 * With --agents <list>: only the listed agents, and no refusal demos.
 */
export function onboardPlan(argv: readonly string[]): { agents: string[]; refusals: boolean } {
  if (argv.includes('--no-refusals')) {
    throw new Error('--no-refusals is gone: --agents <list> onboards only the listed agents');
  }
  const i = argv.indexOf('--agents');
  if (i < 0) return { agents: ['buyer', 'seller'], refusals: true };
  const list = argv[i + 1];
  if (!list || list.startsWith('--'))
    throw new Error('--agents needs a list, e.g. --agents agent-e');
  const agents = [...new Set(list.split(','))];
  for (const a of agents) {
    if (!ONBOARD_AGENTS.includes(a)) throw new Error(`unknown agent ${a}`);
  }
  return { agents, refusals: false };
}

/**
 * onboarding.<rail>.json for the first run on a rail; after that a new name per run, so an
 * earlier run's evidence file is never overwritten.
 */
export function onboardingFileName(
  rail: string,
  agents: readonly string[],
  startedAt: Date,
  baseExists: boolean,
): string {
  if (!/^[a-z0-9]+$/.test(rail)) throw new Error(`odd rail name: ${rail}`);
  if (!baseExists) return `onboarding.${rail}.json`;
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  return `onboarding.${rail}.${[...agents].sort().join('+')}.${stamp}.json`;
}
