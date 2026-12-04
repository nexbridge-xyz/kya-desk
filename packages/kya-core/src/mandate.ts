/**
 * The owner's mandate: an RFC 8785 (JCS) document signed with the owner's Concordium account key,
 * using the wallets' "sign message" scheme. The Desk checks the signature against the registered
 * owner account's on-chain keys, keeps the mandate's hash in the evidence log and never loads
 * outside it. Signing happens in the owner's wallet; the Desk only verifies.
 *
 * Parsing is strict (exact fields, canonical formats), so a signed mandate cannot be read as any
 * other message, and the signed text is always the JCS form of the parsed document.
 */
import { AccountAddress } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { KYAJPY_DECIMALS, formatYen, parseAmount } from './amount.js';
import { verifyAccountMessage } from './signatures.js';
import type { Address, AgentId, CheckResult, Mandate, Sha256Hex } from './types.js';
import { canonicalize } from './util/jcs.js';
import { jcsSha256 } from './util/hash.js';

export const MANDATE_FIELDS = [
  'agentId',
  'agentWallet',
  'balanceCap',
  'dailyLoad',
  'expiresAt',
  'nonce',
  'ownerAccount',
  'purpose',
  'token',
  'version',
] as const;

const PURPOSE_MAX = 200;
// Printable text only: no control characters, no lone surrogates.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type MandateParse = { ok: true; mandate: Mandate } | { ok: false; reason: string };

const isAddress = (v: unknown): v is string => {
  if (typeof v !== 'string') return false;
  try {
    AccountAddress.fromBase58(v);
    return true;
  } catch {
    return false;
  }
};

export function parseMandate(value: unknown, decimals: number = KYAJPY_DECIMALS): MandateParse {
  const fail = (reason: string): MandateParse => ({ ok: false, reason });
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail('the mandate is not a JSON object');
  }
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v).sort();
  if (keys.join(',') !== MANDATE_FIELDS.join(',')) {
    return fail(`the mandate must have exactly these fields: ${MANDATE_FIELDS.join(', ')}`);
  }
  if (v.version !== 1) return fail('the mandate version must be 1');
  if (typeof v.agentId !== 'string' || !/^[0-9a-f]{16}$/.test(v.agentId)) {
    return fail('agentId must be the registry token id in 16 lowercase hex characters');
  }
  if (!isAddress(v.agentWallet)) return fail('agentWallet is not an account address');
  if (!isAddress(v.ownerAccount)) return fail('ownerAccount is not an account address');
  if (v.token !== 'KYAJPY') return fail('token must be "KYAJPY"');
  const amount = new RegExp(`^(0|[1-9][0-9]{0,14})\\.[0-9]{${decimals}}$`);
  for (const field of ['balanceCap', 'dailyLoad'] as const) {
    if (typeof v[field] !== 'string' || !amount.test(v[field])) {
      return fail(
        `${field} must be a plain decimal with exactly ${decimals} decimals, e.g. "50000.00"`,
      );
    }
  }
  if (
    typeof v.expiresAt !== 'string' ||
    Number.isNaN(Date.parse(v.expiresAt)) ||
    new Date(v.expiresAt).toISOString() !== v.expiresAt
  ) {
    return fail('expiresAt must be an ISO 8601 UTC time like "2027-03-01T00:00:00.000Z"');
  }
  if (
    typeof v.purpose !== 'string' ||
    v.purpose.trim().length === 0 ||
    v.purpose.length > PURPOSE_MAX ||
    CONTROL.test(v.purpose)
  ) {
    return fail(`purpose must be 1 to ${PURPOSE_MAX} printable characters`);
  }
  if (typeof v.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(v.nonce)) {
    return fail('nonce must be 32 random bytes in lowercase hex');
  }
  try {
    canonicalize(v); // rejects lone surrogates and anything else JCS cannot carry exactly
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  return { ok: true, mandate: v as unknown as Mandate };
}

/** The exact text the owner signs: the mandate's JCS form. */
export const mandateMessage = (mandate: Mandate): string => canonicalize(mandate);

/** sha256 over the JCS form: what the evidence log and decision records keep. */
export const mandateHash = (mandate: Mandate): Sha256Hex => jcsSha256(mandate);

export interface MandateExpectation {
  /** From the registry when the Desk decides. */
  agentId: AgentId;
  agentWallet: Address;
  ownerAccount: Address;
  /** The tier's upper bounds. The mandate sets the actual values at or below them. */
  limits: { balanceCap: bigint; dailyLoad: bigint; maxValidityMs: number };
  decimals?: number;
  now: Date;
  /** True when the Desk has already accepted a mandate with this nonce. */
  nonceUsed: (nonce: string) => boolean;
  /**
   * True when the Desk has already accepted a mandate with this hash (which covers the nonce).
   * Covers decisions recorded before the log kept nonces.
   */
  hashUsed?: (hash: Sha256Hex) => boolean;
}

export interface MandateTerms {
  balanceCap: bigint;
  dailyLoad: bigint;
  expiresAt: Date;
}

/** The checks that need no chain access: matches, limits, notExpired. */
export function mandateTermChecks(
  mandate: Mandate,
  expect: MandateExpectation,
): { checks: CheckResult[]; terms: MandateTerms } {
  const decimals = expect.decimals ?? KYAJPY_DECIMALS;
  const balanceCap = parseAmount(mandate.balanceCap, decimals);
  const dailyLoad = parseAmount(mandate.dailyLoad, decimals);
  const expiresAt = new Date(mandate.expiresAt);
  const yenOf = (v: bigint): string => formatYen(v, decimals);

  const mismatches: string[] = [];
  if (mandate.agentId !== expect.agentId) mismatches.push('another agent');
  if (mandate.agentWallet !== expect.agentWallet)
    mismatches.push('a wallet that is not the registered agent wallet');
  if (mandate.ownerAccount !== expect.ownerAccount)
    mismatches.push('an owner that is not the registered owner');
  const reused =
    expect.nonceUsed(mandate.nonce) || (expect.hashUsed?.(mandateHash(mandate)) ?? false);
  const matches: CheckResult = {
    id: 'mandate.matches',
    passed: mismatches.length === 0 && !reused,
    detail:
      mismatches.length > 0
        ? `The mandate names ${mismatches.join(' and ')}.`
        : reused
          ? 'The mandate nonce has been used before; a mandate is accepted once.'
          : 'The mandate names this agent, its registered wallet and owner, and a nonce not seen before.',
  };

  const validityMs = expiresAt.getTime() - expect.now.getTime();
  const problems: string[] = [];
  if (balanceCap <= 0n || balanceCap > expect.limits.balanceCap) {
    problems.push(
      `balance cap ${yenOf(balanceCap)} is outside 0 to ${yenOf(expect.limits.balanceCap)}`,
    );
  }
  if (dailyLoad <= 0n || dailyLoad > expect.limits.dailyLoad) {
    problems.push(
      `daily load ${yenOf(dailyLoad)} is outside 0 to ${yenOf(expect.limits.dailyLoad)}`,
    );
  }
  if (dailyLoad > balanceCap) problems.push('the daily load is above the balance cap');
  if (validityMs > expect.limits.maxValidityMs) {
    problems.push(
      `it lasts longer than ${Math.round(expect.limits.maxValidityMs / 86_400_000)} days`,
    );
  }
  const limits: CheckResult = {
    id: 'mandate.limits',
    passed: problems.length === 0,
    detail:
      problems.length > 0
        ? `The mandate is outside the tier limits: ${problems.join('; ')}.`
        : `Balance cap ${yenOf(balanceCap)} and daily load ${yenOf(dailyLoad)} are within the tier limits (${yenOf(expect.limits.balanceCap)} and ${yenOf(expect.limits.dailyLoad)}).`,
  };

  const notExpired: CheckResult = {
    id: 'mandate.notExpired',
    passed: validityMs > 0,
    detail:
      validityMs > 0
        ? `The mandate is valid until ${mandate.expiresAt}.`
        : `The mandate expired at ${mandate.expiresAt}.`,
  };

  return { checks: [matches, limits, notExpired], terms: { balanceCap, dailyLoad, expiresAt } };
}

export interface MandateVerification {
  passed: boolean;
  checks: CheckResult[];
  mandate?: Mandate;
  hash?: Sha256Hex;
  terms?: MandateTerms;
}

/**
 * Verifies a signed mandate as received over HTTP: `{ mandate, signature }`. The signature must
 * verify against the registered owner's on-chain keys, whatever account the document names.
 */
export async function verifySignedMandate(
  client: ConcordiumGRPCClient,
  signed: unknown,
  expect: MandateExpectation,
): Promise<MandateVerification> {
  const body =
    typeof signed === 'object' && signed !== null ? (signed as Record<string, unknown>) : {};
  const parsed = parseMandate(body.mandate, expect.decimals);
  if (!parsed.ok) {
    const skipped = 'Not evaluated: the mandate is malformed.';
    return {
      passed: false,
      checks: [
        {
          id: 'mandate.signature',
          passed: false,
          detail: `The mandate is malformed: ${parsed.reason}.`,
        },
        { id: 'mandate.matches', passed: false, detail: skipped },
        { id: 'mandate.limits', passed: false, detail: skipped },
        { id: 'mandate.notExpired', passed: false, detail: skipped },
      ],
    };
  }
  const mandate = parsed.mandate;
  const signature = await verifyAccountMessage(
    client,
    expect.ownerAccount,
    mandateMessage(mandate),
    body.signature,
  );
  const signatureCheck: CheckResult = {
    id: 'mandate.signature',
    passed: signature.ok,
    detail: signature.ok
      ? `Signed with the on-chain keys of the registered owner account ${expect.ownerAccount}.`
      : `The mandate signature does not verify: ${signature.reason}.`,
  };
  const { checks, terms } = mandateTermChecks(mandate, expect);
  const all = [signatureCheck, ...checks];
  return {
    passed: all.every((c) => c.passed),
    checks: all,
    mandate,
    hash: mandateHash(mandate),
    terms,
  };
}
