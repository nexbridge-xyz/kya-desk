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
 * Energy each signer's drill transactions may use, in NRG. The node takes a transaction only if
 * its sender has the CCD for all the energy the transaction allows, at the rate of the moment, so
 * the preflight converts these with the chain's current parameters (drillFeeNeeds).
 *
 * - payment: the attacker's first transfer, which the contract accepts. It used 1,512 NRG on
 *   2026-12-07. The rail, like the registry, allows the dry run's energy plus 20% and 500 NRG.
 * - rejected: a transfer the contract rejects in its dry run, that is the attacker's retry after
 *   the freeze and the payer's transfer to an unlisted account. The rail allows 10,000 NRG of
 *   execution for it, plus the base cost. On 2026-12-07 11,000 NRG came to about 117.5 CCD, and
 *   the drill's retry was not sent: the attacker's account held about 34 CCD.
 * - revoke: the owner's revocation. It used 1,946 NRG on 2026-12-07.
 */
export const DRILL_NRG = { payment: 3_000n, rejected: 11_000n, revoke: 4_000n } as const;

export type DrillSigner = 'wallet' | 'owner' | 'payer';

/** Each signer's energy: the attacker pays once and retries, the owner revokes, the payer pays. */
export const DRILL_SIGNER_NRG: Readonly<Record<DrillSigner, bigint>> = {
  wallet: DRILL_NRG.payment + DRILL_NRG.rejected,
  owner: DRILL_NRG.revoke,
  payer: DRILL_NRG.rejected,
};

const SIGNER: Record<DrillSigner, string> = {
  wallet: 'the drill wallet',
  owner: 'the owner',
  payer: 'the payer',
};
const WHY: Record<DrillSigner, string> = {
  wallet: 'its first payment and the retry the contract rejects',
  owner: 'the revocation',
  payer: 'its transfer the contract rejects',
};
const SIGNERS = Object.keys(SIGNER) as DrillSigner[];

/** The micro CCD each signer needs available, at the rate `microCcdFor` gives for an energy. */
export function drillFeeNeeds(microCcdFor: (nrg: bigint) => bigint): Record<DrillSigner, bigint> {
  return {
    wallet: microCcdFor(DRILL_SIGNER_NRG.wallet),
    owner: microCcdFor(DRILL_SIGNER_NRG.owner),
    payer: microCcdFor(DRILL_SIGNER_NRG.payer),
  };
}

const ccd = (micro: bigint) => Number(micro) / 1e6;

/** Which signers have too little CCD available for their fees (empty when all can pay). */
export function ccdProblems(
  available: Record<DrillSigner, bigint>,
  need: Record<DrillSigner, bigint>,
): string[] {
  return SIGNERS.filter((k) => available[k] < need[k]).map(
    (k) =>
      `${SIGNER[k]} has ${ccd(available[k])} CCD available; at the current rate its drill fees ` +
      `need ${ccd(need[k])} CCD (${DRILL_SIGNER_NRG[k]} NRG: ${WHY[k]})`,
  );
}

/** One line for the preflight: what each signer has and needs. */
export function feeLine(
  available: Record<DrillSigner, bigint>,
  need: Record<DrillSigner, bigint>,
): string {
  return (
    'fees at the current rate: ' +
    SIGNERS.map((k) => `${SIGNER[k]} needs ${ccd(need[k])} CCD, has ${ccd(available[k])}`).join(
      '; ',
    )
  );
}
