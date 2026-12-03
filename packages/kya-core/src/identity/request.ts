/**
 * Proof requests the Desk sends to an agent's owner (Concordium Verify and Access, SDK V1 types).
 *
 * The Desk only asks and verifies. The proof itself is made on the owner's side, in the owner's
 * wallet; the Desk never holds an owner's seed or key. The request is anchored on chain by the
 * `desk-ops` account with RegisterData; the anchor holds a hash of the request and nothing else.
 *
 * Tier 2 (owner): age at or above the minimum, from a range proof on the date of birth, and
 * country of residence in the allowed set, from a membership proof. Neither value is revealed.
 * Tier 3 (business): the company identity reveals its legal name.
 * Both use account claims, so the Desk learns which account made the proof and can require it to
 * be the agent's registered owner.
 */
import { IdentityProviderDID, TransactionHash, VerificationRequestV1 } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { registerData } from '../chain/anchor.js';
import type { AnchorAccount } from '../chain/anchor.js';
import type { ExplorerLinks } from '../chain/explorer.js';
import type { KyaConfig } from '../config.js';
import type { Sha256Hex, TxRef } from '../types.js';

export type ProofKind = 'owner' | 'business';

/** Everything the Desk needs to ask for and judge a proof. Built from config. */
export interface IdentityPolicy {
  didNetwork: 'Testnet';
  minimumAge: number;
  allowedResidence: readonly string[];
  ownerIssuers: readonly number[];
  businessIssuers: readonly number[];
  resourceId: string;
}

export function identityPolicy(config: KyaConfig): IdentityPolicy {
  return {
    didNetwork: config.identity.didNetwork,
    minimumAge: config.tiers.tier2.minimumAge,
    allowedResidence: config.tiers.tier2.allowedResidence,
    ownerIssuers: config.identity.ownerIssuers,
    businessIssuers: config.identity.businessIssuers,
    resourceId: config.identity.resourceId,
  };
}

export function acceptedIssuers(kind: ProofKind, policy: IdentityPolicy): readonly number[] {
  return kind === 'owner' ? policy.ownerIssuers : policy.businessIssuers;
}

/** Lower bound the SDK uses for date-of-birth ranges (its MIN_DATE). */
export const DOB_LOWER_BOUND = '18000101';

const ymd = (year: number, monthIndex: number, day: number): string => {
  const d = new Date(Date.UTC(year, monthIndex, day));
  return (
    String(d.getUTCFullYear()).padStart(4, '0') +
    String(d.getUTCMonth() + 1).padStart(2, '0') +
    String(d.getUTCDate()).padStart(2, '0')
  );
};

/**
 * Exclusive upper bound (YYYYMMDD) for the date of birth of someone who is at least
 * `minimumAge` on the UTC date of `now`: the day after the same calendar date `minimumAge` years
 * earlier. On 29 February, a year without that date counts from 28 February.
 */
export function dobUpperBound(minimumAge: number, now: Date): string {
  if (!Number.isInteger(minimumAge) || minimumAge < 0 || minimumAge > 150) {
    throw new Error(`minimum age must be a whole number of years, got ${minimumAge}`);
  }
  const year = now.getUTCFullYear() - minimumAge;
  const month = now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(now.getUTCDate(), daysInMonth);
  return ymd(year, month, day + 1);
}

export function proofClaims(
  kind: ProofKind,
  policy: IdentityPolicy,
  now: Date,
): VerificationRequestV1.SubjectClaims[] {
  const issuers = acceptedIssuers(kind, policy).map(
    (index) => new IdentityProviderDID(policy.didNetwork, index),
  );
  return VerificationRequestV1.claimsBuilder()
    .addAccountClaims(issuers, (b) => {
      if (kind === 'owner') {
        b.addRange('dob', DOB_LOWER_BOUND, dobUpperBound(policy.minimumAge, now));
        b.addMembership('countryOfResidence', [...policy.allowedResidence]);
      } else {
        b.revealAttribute('legalName');
      }
    })
    .getClaims();
}

export interface ProofRequestInput {
  kind: ProofKind;
  /** proofBinding(agentId, agentWallet, deskNonce). Becomes the context nonce. */
  binding: Sha256Hex;
  /** The Desk's id for this application. Becomes the context connection id. */
  applicationId: string;
  /** One line the owner sees in the wallet. */
  purpose: string;
  now?: Date;
}

export interface ProofRequestParts {
  context: VerificationRequestV1.Context;
  claims: VerificationRequestV1.SubjectClaims[];
}

export function proofRequestParts(
  input: ProofRequestInput,
  policy: IdentityPolicy,
): ProofRequestParts {
  if (!/^[0-9a-f]{64}$/.test(input.binding)) throw new Error('binding must be a SHA-256 in hex');
  const context = VerificationRequestV1.createSimpleContext(
    Uint8Array.from(Buffer.from(input.binding, 'hex')),
    input.applicationId,
    policy.resourceId,
    input.purpose,
  );
  return { context, claims: proofClaims(input.kind, policy, input.now ?? new Date()) };
}

/** The bytes the request anchor puts on chain: CBOR {type "CCDVRA", version 1, hash}. */
export function requestAnchorBytes(parts: ProofRequestParts): Uint8Array {
  return VerificationRequestV1.createAnchor(parts.context, parts.claims);
}

/** Anchors the request on chain (RegisterData from `account`) and returns the request to send. */
export async function anchorProofRequest(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  account: AnchorAccount,
  parts: ProofRequestParts,
): Promise<{ request: VerificationRequestV1.Type; tx: TxRef }> {
  const { ref } = await registerData(client, links, account, requestAnchorBytes(parts));
  const request = VerificationRequestV1.create(
    parts.context,
    parts.claims,
    TransactionHash.fromHexString(ref.hash),
  );
  return { request, tx: ref };
}
