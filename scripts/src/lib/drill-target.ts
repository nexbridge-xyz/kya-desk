/**
 * Which agent the freeze drill runs on, from the command line. Pure, so the rules are tested
 * without a chain or key files.
 *
 *   --agent <number>       the drill agent (required): its key is treated as leaked, its owner
 *                          revokes it, the Desk freezes it
 *   --wallet-key <role>    key file role of its registered wallet (default for known agents)
 *   --owner-key <role>     key file role of its registry owner (default for known agents)
 *   --payer <number>       the listed agent that pays an unlisted account in step 6 (default #1679)
 *   --confirm              run it; without, preflight only
 */
import { RegistryReader } from '@kya-desk/kya-core';
import type { RegistryAgent } from '@kya-desk/kya-core';

export interface DrillAgent {
  number: number;
  agentId: string;
  walletKey: string;
  ownerKey?: string;
}

export interface DrillArgs {
  target: Required<DrillAgent>;
  payer: DrillAgent;
  confirm: boolean;
}

/** Our agents whose key file roles are known (docs/TESTNET.md). */
export const KNOWN_DRILL_KEYS: Readonly<Record<number, { walletKey: string; ownerKey: string }>> = {
  1679: { walletKey: 'agent-a', ownerKey: 'owner-a' },
  1697: { walletKey: 'agent-c', ownerKey: 'owner-b' },
  1751: { walletKey: 'agent-b', ownerKey: 'owner-b' },
};

/** The seller is the attacker's payee, and these roles never act as an agent or owner. */
export const SELLER_NUMBER = 1680;
const RESERVED_ROLES = new Set(['issuer', 'desk-ops', 'seller']);
const ROLE = /^[a-z][a-z0-9-]{0,31}$/;

function value(argv: readonly string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
}

function agentNumber(raw: string, flag: string): number {
  if (!/^\d{1,9}$/.test(raw)) throw new Error(`${flag} takes an agent number, e.g. 1751`);
  return Number(raw);
}

function role(raw: string | undefined, flag: string): string | undefined {
  if (raw === undefined) return undefined;
  if (!ROLE.test(raw)) throw new Error(`${flag}: not a key role name: ${raw}`);
  if (RESERVED_ROLES.has(raw)) throw new Error(`${flag}: ${raw} cannot act in the drill`);
  return raw;
}

export function parseDrillArgs(argv: readonly string[]): DrillArgs {
  const rawAgent = value(argv, '--agent');
  if (rawAgent === undefined) throw new Error('name the drill agent: --agent <number>');
  const number = agentNumber(rawAgent, '--agent');
  if (number === SELLER_NUMBER) throw new Error(`#${SELLER_NUMBER} is the seller, the payee`);
  const known = KNOWN_DRILL_KEYS[number];
  const walletKey = role(value(argv, '--wallet-key'), '--wallet-key') ?? known?.walletKey;
  const ownerKey = role(value(argv, '--owner-key'), '--owner-key') ?? known?.ownerKey;
  if (!walletKey || !ownerKey) {
    throw new Error(`#${number} is not a known agent: give --wallet-key and --owner-key`);
  }
  if (walletKey === ownerKey) throw new Error('the wallet key and the owner key must differ');

  const payerNumber = agentNumber(value(argv, '--payer') ?? '1679', '--payer');
  if (payerNumber === number) throw new Error('the payer of step 6 must be another agent');
  const payerKeys = KNOWN_DRILL_KEYS[payerNumber];
  if (!payerKeys) throw new Error(`--payer #${payerNumber} is not a known agent`);
  if (payerKeys.walletKey === walletKey) throw new Error('the payer must use another wallet');

  return {
    target: {
      number,
      agentId: RegistryReader.tokenIdFromNumber(number),
      walletKey,
      ownerKey,
    },
    payer: {
      number: payerNumber,
      agentId: RegistryReader.tokenIdFromNumber(payerNumber),
      walletKey: payerKeys.walletKey,
    },
    confirm: argv.includes('--confirm'),
  };
}

/** Why the registry entry does not fit the drill (empty when it does). */
export function registryProblems(
  agent: Pick<DrillAgent, 'number'>,
  entry: RegistryAgent | undefined,
): string[] {
  if (!entry) return [`#${agent.number} is not in the registry`];
  const problems: string[] = [];
  if (entry.status !== 'active')
    problems.push(`#${agent.number} is ${entry.status} in the registry`);
  if (!entry.agentWallet) problems.push(`#${agent.number} has no registered wallet`);
  return problems;
}

/** Why the loaded keys are not the registered wallet and owner (empty when they are). */
export function keyProblems(
  target: Required<DrillAgent>,
  entry: RegistryAgent,
  loaded: { wallet: string; owner: string },
): string[] {
  const problems: string[] = [];
  if (loaded.wallet !== entry.agentWallet) {
    problems.push(`--wallet-key ${target.walletKey} is not #${target.number}'s registered wallet`);
  }
  if (loaded.owner !== entry.ownerAccount) {
    problems.push(`--owner-key ${target.ownerKey} is not #${target.number}'s registry owner`);
  }
  return problems;
}

/**
 * CCD each signer needs for its drill transactions, with headroom over the 2026-12-05 fees
 * (docs/TESTNET.md, freeze drill): the attacker sends two token transfers (~14.6 and ~7.2 CCD),
 * the owner one revocation (~19 CCD), the payer one transfer (~7.3 CCD).
 */
export const DRILL_MIN_CCD = { wallet: 40, owner: 30, payer: 15 } as const;

/** Which signers hold too little CCD for their fees (empty when all can pay). */
export function ccdProblems(microCcd: { wallet: bigint; owner: bigint; payer: bigint }): string[] {
  const names = { wallet: 'the drill wallet', owner: 'the owner', payer: 'the payer' } as const;
  return (Object.keys(DRILL_MIN_CCD) as Array<keyof typeof DRILL_MIN_CCD>)
    .filter((k) => microCcd[k] < BigInt(DRILL_MIN_CCD[k]) * 1_000_000n)
    .map(
      (k) =>
        `${names[k]} holds ${Number(microCcd[k]) / 1e6} CCD; its drill fees need at least ${DRILL_MIN_CCD[k]}`,
    );
}
