/**
 * Desk-side verification of an owner's or business's proof (Verify and Access, SDK V1 types).
 *
 * Every step runs here, one by one, and each becomes a named check in the decision record: the
 * request anchor, the zero-knowledge proofs against chain data, the credential's status, the
 * context (binding and block), the statements, the identity provider and the account behind the
 * credential.
 *
 * After a pass, the Desk keeps the full audit record privately and anchors only its hash.
 */
import { isoDate } from '../agent-number.js';
import {
  AccountAddress,
  BlockHash,
  CredentialRegistrationId,
  CredentialStatus,
  TransactionHash,
  VerifiablePresentationV1,
  VerificationAuditRecordV1,
  VerificationRequestV1,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient, GivenContext } from '@concordium/web-sdk';
import { registerData } from '../chain/anchor.js';
import type { AnchorAccount } from '../chain/anchor.js';
import type { ExplorerLinks } from '../chain/explorer.js';
import type { Address, CheckResult, Sha256Hex, TxRef } from '../types.js';
import { acceptedIssuers, dobUpperBound } from './request.js';
import type { IdentityPolicy, ProofKind } from './request.js';

const short = (s: string, n = 12): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------------------------

/** The parts of a requested or presented atomic statement the Desk compares. */
export interface StatementLike {
  type: string;
  attributeTag: string;
  lower?: unknown;
  upper?: unknown;
  set?: readonly unknown[];
  attributeValue?: unknown;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  if (typeof a === 'bigint' && typeof b === 'bigint') return a === b;
  return false;
}

function sameSet(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return (
    a.every((x) => b.some((y) => sameValue(x, y))) && b.every((y) => a.some((x) => sameValue(x, y)))
  );
}

/**
 * Checks that the presented statements are exactly the requested ones, in order. A reveal request
 * is answered by an AttributeValue statement. Returns a reason when they differ.
 */
export function matchStatements(
  requested: readonly StatementLike[],
  presented: readonly StatementLike[],
): string | undefined {
  if (requested.length !== presented.length) {
    return `the proof has ${presented.length} statements; the request asked for ${requested.length}`;
  }
  for (const [i, r] of requested.entries()) {
    const p = presented[i]!;
    const n = i + 1;
    if (r.attributeTag !== p.attributeTag) {
      return `statement ${n} is about ${p.attributeTag}; the request asked about ${r.attributeTag}`;
    }
    switch (r.type) {
      case 'AttributeInRange':
        if (p.type !== r.type || !sameValue(r.lower, p.lower) || !sameValue(r.upper, p.upper)) {
          return `statement ${n} does not prove the requested range for ${r.attributeTag}`;
        }
        break;
      case 'AttributeInSet':
      case 'AttributeNotInSet':
        if (p.type !== r.type || !sameSet(r.set, p.set)) {
          return `statement ${n} does not prove the requested set for ${r.attributeTag}`;
        }
        break;
      case 'RevealAttribute':
        if (p.type !== 'AttributeValue') {
          return `statement ${n} does not reveal ${r.attributeTag}`;
        }
        break;
      default:
        return `statement ${n} has a type the Desk does not request (${r.type})`;
    }
  }
  return undefined;
}

/** A context item's value as text: hex for nonces and block hashes, the string otherwise. */
export function contextValue(item: GivenContext): string {
  switch (item.label) {
    case 'Nonce':
    case 'PaymentHash':
      return Buffer.from(item.context).toString('hex');
    case 'BlockHash':
      return BlockHash.toHexString(item.context);
    default:
      return String(item.context);
  }
}

/** The single Nonce in a context, in hex. */
export function contextNonce(context: { given: readonly GivenContext[] }): string | undefined {
  const nonces = context.given.filter((c) => c.label === 'Nonce');
  return nonces.length === 1 ? contextValue(nonces[0]!) : undefined;
}

/**
 * The proof's context must repeat the request's given context exactly, fill each requested item
 * once, and name as BlockHash the block that holds the request anchor.
 */
export function compareProofContext(
  requested: VerificationRequestV1.Context,
  proven: { given: readonly GivenContext[]; requested: readonly GivenContext[] },
  anchorBlockHash: string,
): string | undefined {
  try {
    const key = (c: GivenContext): string => `${c.label}=${contextValue(c)}`;
    const want = requested.given.map(key).sort();
    const got = proven.given.map(key).sort();
    if (want.length !== got.length || want.some((w, i) => w !== got[i])) {
      return 'the proof context differs from the request context';
    }
    if (proven.requested.length !== requested.requested.length) {
      return 'the proof fills a different set of requested context items';
    }
    for (const label of requested.requested) {
      if (proven.requested.filter((c) => c.label === label).length !== 1) {
        return `the proof does not fill the requested ${label} exactly once`;
      }
    }
    const block = proven.requested.find((c) => c.label === 'BlockHash');
    if (block && contextValue(block) !== anchorBlockHash) {
      return 'the proof names a different block than the one holding the request anchor';
    }
    return undefined;
  } catch (e) {
    return `the proof context cannot be read: ${message(e)}`;
  }
}

const CRED_DID = /^did:ccd:(testnet|mainnet):cred:([0-9a-f]{96})$/;
const IDP_DID = /^did:ccd:(testnet|mainnet):idp:(\d{1,10})$/;

export function parseCredentialDid(did: string): { network: string; credId: string } | undefined {
  const m = CRED_DID.exec(did);
  return m ? { network: m[1]!, credId: m[2]! } : undefined;
}

export function parseIssuerDid(did: string): { network: string; index: number } | undefined {
  const m = IDP_DID.exec(did);
  return m ? { network: m[1]!, index: Number(m[2]) } : undefined;
}

// ---------------------------------------------------------------------------------------------
// Verification against the chain
// ---------------------------------------------------------------------------------------------

export interface ProofExpectation {
  kind: ProofKind;
  /** The agent's owner account as the registry reports it when the Desk decides. */
  ownerAccount: Address;
  /** proofBinding(agentId, agentWallet, deskNonce), recomputed by the Desk. */
  binding: Sha256Hex;
  policy: IdentityPolicy;
  now?: Date;
}

export interface ProofVerification {
  passed: boolean;
  checks: CheckResult[];
  credential?: { credId: string; account: Address; identityProvider: number };
  /** Attribute values the proof reveals. Business proofs reveal the legal name; owner proofs nothing. */
  revealed: Record<string, string>;
  requestAnchor: { hash: string; blockHash?: string; explorerUrl: string };
}

const check = (
  id: CheckResult['id'],
  passed: boolean,
  detail: string,
  ref?: string,
): CheckResult => (ref ? { id, passed, detail, ref } : { id, passed, detail });

export async function verifyProof(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  request: VerificationRequestV1.Type,
  presentationJson: unknown,
  expect: ProofExpectation,
): Promise<ProofVerification> {
  const now = expect.now ?? new Date();
  const { kind, policy } = expect;
  const anchorHash = TransactionHash.toHexString(request.transactionRef);
  const anchorUrl = links.tx(anchorHash);
  const issuers = acceptedIssuers(kind, policy);
  const notEvaluated = 'Not evaluated: the proof itself did not verify.';

  let failure: string | undefined;
  let anchorBlock: string | undefined;
  let proven: VerifiablePresentationV1.Request | undefined;
  let claim: VerifiablePresentationV1.AccountClaims | undefined;
  let credential: ProofVerification['credential'];

  // 1. The request anchor is a finalized RegisterData transaction holding this request's hash.
  try {
    const outcome = await VerificationRequestV1.verifyAnchor(request, client);
    anchorBlock = BlockHash.toHexString(outcome.blockHash);
  } catch (e) {
    failure = `The request anchor ${short(anchorHash)} does not match this request: ${message(e)}.`;
  }

  // 2. The zero-knowledge proofs verify against chain data, and every credential is active.
  if (!failure) {
    try {
      const presentation = VerifiablePresentationV1.fromJSON(
        presentationJson as VerifiablePresentationV1.JSON,
      );
      const result = await VerifiablePresentationV1.verifyWithNode(
        presentation,
        client,
        policy.didNetwork,
      );
      if (result.type === 'failed') {
        failure = `The presentation does not verify: ${result.error.message}.`;
      } else if (!result.result.credentialsStatus.every((s) => s === CredentialStatus.Active)) {
        const statuses = result.result.credentialsStatus.map((s) => CredentialStatus[s]).join(', ');
        failure = `A credential in the presentation is not active (${statuses}).`;
      } else {
        proven = result.result.request;
      }
    } catch (e) {
      failure = `The presentation does not verify: ${message(e)}.`;
    }
  }

  // 3. One account credential, from an accepted identity provider, found on chain.
  if (proven && !failure) {
    const [only] = proven.subjectClaims;
    const requestedIssuers = request.subjectClaims[0]?.issuers.map((i) => i.index) ?? [];
    const credDid =
      only && VerifiablePresentationV1.isAccountClaims(only)
        ? parseCredentialDid(only.id)
        : undefined;
    const issuerDid = only ? parseIssuerDid(only.issuer) : undefined;
    if (proven.subjectClaims.length !== 1 || request.subjectClaims.length !== 1 || !only) {
      failure = 'The proof must answer exactly one claim.';
    } else if (!VerifiablePresentationV1.isAccountClaims(only)) {
      failure =
        'The proof uses an identity credential; the Desk asks for an account credential so it can tie the proof to the registered owner.';
    } else if (
      !credDid ||
      !issuerDid ||
      credDid.network !== 'testnet' ||
      issuerDid.network !== 'testnet'
    ) {
      failure = 'The proof names a credential or identity provider outside testnet.';
    } else if (!issuers.includes(issuerDid.index) || !requestedIssuers.includes(issuerDid.index)) {
      failure = `Identity provider ${issuerDid.index} is not accepted for ${kind} proofs (accepted: ${issuers.join(', ')}).`;
    } else {
      try {
        const info = await client.getAccountInfo(
          CredentialRegistrationId.fromHexString(credDid.credId),
        );
        const onChain = Object.values(info.accountCredentials).find(
          (c) => c.value.type === 'normal' && c.value.contents.credId === credDid.credId,
        );
        if (!onChain || onChain.value.type !== 'normal') {
          failure = `Credential ${short(credDid.credId)} is not on chain.`;
        } else if (onChain.value.contents.ipIdentity !== issuerDid.index) {
          failure = `Credential ${short(credDid.credId)} was issued by identity provider ${onChain.value.contents.ipIdentity}, not ${issuerDid.index}.`;
        } else {
          claim = only;
          credential = {
            credId: credDid.credId,
            account: AccountAddress.toBase58(info.accountAddress),
            identityProvider: issuerDid.index,
          };
        }
      } catch (e) {
        failure = `The credential's account cannot be read: ${message(e)}.`;
      }
    }
  }

  const proofOk = !failure && !!proven && !!claim && !!credential && !!anchorBlock;
  const checks: CheckResult[] = [
    check(
      'owner.proof',
      proofOk,
      proofOk
        ? `Verify and Access proof checked against chain data: request anchored in transaction ${short(anchorHash)}, credential ${short(credential!.credId)} active, identity provider ${credential!.identityProvider} accepted.`
        : (failure ?? 'The proof did not verify.'),
      anchorUrl,
    ),
  ];

  // 4. Binding: context repeats the request (with the Desk's nonce) and the credential is the owner's.
  if (proofOk) {
    const contextError = compareProofContext(request.context, proven!.context, anchorBlock!);
    const nonce = contextNonce(proven!.context);
    const accountOk = credential!.account === expect.ownerAccount;
    const bindingOk = !contextError && nonce === expect.binding && accountOk;
    checks.push(
      check(
        'owner.binding',
        bindingOk,
        bindingOk
          ? `The proof is bound to this agent, wallet and challenge (${short(expect.binding)}) and was made with a credential of the registered owner account ${short(expect.ownerAccount)}.`
          : contextError
            ? `The proof is not bound to this application: ${contextError}.`
            : nonce !== expect.binding
              ? 'The proof was made for another agent, wallet or challenge.'
              : `The proof was made with account ${short(credential!.account)}, not the registered owner ${short(expect.ownerAccount)}.`,
      ),
    );
  } else {
    checks.push(check('owner.binding', false, notEvaluated));
  }

  // 5. Statements: exactly the requested ones, and still within the current policy.
  const revealed: Record<string, string> = {};
  const requestedStatements = (request.subjectClaims[0]?.statements ??
    []) as readonly StatementLike[];
  const presented = (claim?.statement ?? []) as readonly StatementLike[];
  const statementError = proofOk ? matchStatements(requestedStatements, presented) : notEvaluated;
  const find = (tag: string): StatementLike | undefined =>
    presented.find((s) => s.attributeTag === tag);

  if (kind === 'owner') {
    const dob = find('dob');
    const bound = dobUpperBound(policy.minimumAge, now);
    const ageOk =
      !statementError &&
      dob?.type === 'AttributeInRange' &&
      typeof dob.upper === 'string' &&
      dob.upper <= bound;
    checks.push(
      check(
        'owner.age',
        ageOk,
        ageOk
          ? `The owner proved a date of birth before ${isoDate(String(dob.upper))}, so ${policy.minimumAge} or over; the date itself stays hidden.`
          : (statementError ??
              `The date-of-birth range does not show an age of ${policy.minimumAge} or over.`),
      ),
    );
    const residence = find('countryOfResidence');
    const set = residence?.set ?? [];
    const residenceOk =
      !statementError &&
      residence?.type === 'AttributeInSet' &&
      set.length > 0 &&
      set.every((c) => typeof c === 'string' && policy.allowedResidence.includes(c));
    checks.push(
      check(
        'owner.residence',
        residenceOk,
        residenceOk
          ? `The owner proved a country of residence in {${set.join(', ')}}; the country itself stays hidden.`
          : (statementError ?? 'The residence proof does not use the allowed set of countries.'),
      ),
    );
  } else {
    const businessOk = proofOk && policy.businessIssuers.includes(credential!.identityProvider);
    checks.push(
      check(
        'business.identity',
        businessOk,
        businessOk
          ? `The credential comes from identity provider ${credential!.identityProvider}, which this issuer accepts for business identities.`
          : proofOk
            ? `Identity provider ${credential!.identityProvider} is not on the business list.`
            : notEvaluated,
      ),
    );
    const legal = find('legalName');
    const legalName = typeof legal?.attributeValue === 'string' ? legal.attributeValue.trim() : '';
    const legalOk = !statementError && legal?.type === 'AttributeValue' && legalName.length > 0;
    if (legalOk) revealed.legalName = legalName;
    checks.push(
      check(
        'business.legalName',
        legalOk,
        legalOk
          ? `The business identity revealed its legal name: "${legalName}".`
          : (statementError ?? 'The proof does not reveal a legal name.'),
      ),
    );
  }

  return {
    passed: checks.every((c) => c.passed),
    checks,
    ...(credential ? { credential } : {}),
    revealed,
    requestAnchor: {
      hash: anchorHash,
      explorerUrl: anchorUrl,
      ...(anchorBlock ? { blockHash: anchorBlock } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Audit record: kept privately by the Desk; only its hash goes on chain
// ---------------------------------------------------------------------------------------------

export function auditRecordOf(
  id: string,
  request: VerificationRequestV1.Type,
  presentationJson: unknown,
): VerificationAuditRecordV1.Type {
  const presentation = VerifiablePresentationV1.fromJSON(
    presentationJson as VerifiablePresentationV1.JSON,
  );
  return VerificationAuditRecordV1.create(id, request, presentation);
}

/** The audit record as JSON text, for the Desk's private store. */
export function serializeAuditRecord(record: VerificationAuditRecordV1.Type): string {
  return JSON.stringify(
    record.toJSON(),
    (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
    2,
  );
}

export async function anchorAuditRecord(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  account: AnchorAccount,
  record: VerificationAuditRecordV1.Type,
): Promise<{ tx: TxRef; recordHash: Sha256Hex }> {
  const recordHash = Buffer.from(VerificationAuditRecordV1.computeAnchorHash(record)).toString(
    'hex',
  );
  const { ref } = await registerData(
    client,
    links,
    account,
    VerificationAuditRecordV1.createAnchor(record),
  );
  return { tx: ref, recordHash };
}
