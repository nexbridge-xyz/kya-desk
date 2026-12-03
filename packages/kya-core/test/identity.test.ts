import { BlockHash, VerificationRequestV1 } from '@concordium/web-sdk';
import { describe, expect, it } from 'vitest';
import {
  TESTNET_DEFAULTS,
  compareProofContext,
  contextNonce,
  dobUpperBound,
  identityPolicy,
  matchStatements,
  parseCredentialDid,
  parseIssuerDid,
  proofBinding,
  proofClaims,
  proofRequestParts,
  requestAnchorBytes,
} from '../src/index.js';
import type { StatementLike } from '../src/index.js';

const AGENT = '8f06000000000000';
const WALLET = '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63';
const OTHER_WALLET = '46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR';
const NONCE = 'ab'.repeat(32);
const policy = identityPolicy(TESTNET_DEFAULTS);
const NOW = new Date('2026-12-03T09:00:00Z');

describe('proof binding', () => {
  it('is a stable SHA-256 of agent, wallet and desk nonce', () => {
    const b = proofBinding(AGENT, WALLET, NONCE);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(proofBinding(AGENT, WALLET, NONCE)).toBe(b);
    expect(proofBinding('9006000000000000', WALLET, NONCE)).not.toBe(b);
    expect(proofBinding(AGENT, OTHER_WALLET, NONCE)).not.toBe(b);
    expect(proofBinding(AGENT, WALLET, 'cd'.repeat(32))).not.toBe(b);
  });

  it('refuses malformed inputs', () => {
    expect(() => proofBinding('1679', WALLET, NONCE)).toThrow(/agent id/);
    expect(() => proofBinding(AGENT, 'not-an-address', NONCE)).toThrow();
    expect(() => proofBinding(AGENT, WALLET, 'short')).toThrow(/nonce/);
  });
});

describe('date-of-birth bound for a minimum age', () => {
  it('is the day after the same date minimumAge years ago', () => {
    expect(dobUpperBound(18, NOW)).toBe('20081204');
    expect(dobUpperBound(18, new Date('2026-12-31T23:59:59Z'))).toBe('20090101');
  });

  it('counts 29 February from 28 February in years without it', () => {
    // On 2028-02-29 someone born 2010-02-28 is 18; someone born 2010-03-01 is not yet.
    expect(dobUpperBound(18, new Date('2028-02-29T12:00:00Z'))).toBe('20100301');
    expect(dobUpperBound(4, new Date('2024-02-29T12:00:00Z'))).toBe('20200301');
  });
});

describe('proof requests', () => {
  it('asks owners for age and residence from an account credential, revealing neither', () => {
    const [claim] = proofClaims('owner', policy, NOW);
    expect(claim?.source).toEqual(['accountCredential']);
    expect(claim?.issuers.map((i) => i.toJSON())).toEqual(
      policy.ownerIssuers.map((i) => `did:ccd:testnet:idp:${i}`),
    );
    expect(claim?.statements).toEqual([
      { type: 'AttributeInRange', attributeTag: 'dob', lower: '18000101', upper: '20081204' },
      {
        type: 'AttributeInSet',
        attributeTag: 'countryOfResidence',
        set: [...policy.allowedResidence],
      },
    ]);
  });

  it('asks businesses to reveal the legal name', () => {
    const [claim] = proofClaims('business', policy, NOW);
    expect(claim?.statements).toEqual([{ type: 'RevealAttribute', attributeTag: 'legalName' }]);
    expect(claim?.issuers.map((i) => i.index)).toEqual([...policy.businessIssuers]);
  });

  it('puts the binding in the context nonce and only a hash in the on-chain anchor', () => {
    const binding = proofBinding(AGENT, WALLET, NONCE);
    const parts = proofRequestParts(
      {
        kind: 'owner',
        binding,
        applicationId: 'app-1',
        purpose: 'Owner check for agent #1679',
        now: NOW,
      },
      policy,
    );
    expect(contextNonce(parts.context)).toBe(binding);
    const anchor = requestAnchorBytes(parts);
    expect(anchor.byteLength).toBeLessThanOrEqual(256);
    const decoded = VerificationRequestV1.decodeAnchor(anchor);
    expect(Object.keys(decoded).sort()).toEqual(['hash', 'type', 'version']);
    expect(decoded.type).toBe('CCDVRA');
    expect(Buffer.from(decoded.hash).toString('hex')).toBe(
      Buffer.from(VerificationRequestV1.computeAnchorHash(parts.context, parts.claims)).toString(
        'hex',
      ),
    );
    const text = Buffer.from(anchor).toString('latin1');
    for (const leak of ['JP', 'dob', 'app-1', 'Owner check']) expect(text).not.toContain(leak);
  });
});

describe('statement matching', () => {
  const requested: StatementLike[] = [
    { type: 'AttributeInRange', attributeTag: 'dob', lower: '18000101', upper: '20081204' },
    { type: 'AttributeInSet', attributeTag: 'countryOfResidence', set: ['JP', 'DE'] },
    { type: 'RevealAttribute', attributeTag: 'legalName' },
  ];
  const presented: StatementLike[] = [
    { type: 'AttributeInRange', attributeTag: 'dob', lower: '18000101', upper: '20081204' },
    { type: 'AttributeInSet', attributeTag: 'countryOfResidence', set: ['DE', 'JP'] },
    { type: 'AttributeValue', attributeTag: 'legalName', attributeValue: 'Example FX Data K.K.' },
  ];

  it('accepts exactly the requested statements (set order does not matter)', () => {
    expect(matchStatements(requested, presented)).toBeUndefined();
  });

  it('refuses a weaker range, another set, a missing reveal or a different count', () => {
    const weaker = presented.map((s, i) => (i === 0 ? { ...s, upper: '20261204' } : s));
    expect(matchStatements(requested, weaker)).toMatch(/range/);
    const wider = presented.map((s, i) => (i === 1 ? { ...s, set: ['DE', 'JP', 'US'] } : s));
    expect(matchStatements(requested, wider)).toMatch(/set/);
    const noReveal = presented.map((s, i) =>
      i === 2 ? { ...s, type: 'AttributeInSet', set: [] } : s,
    );
    expect(matchStatements(requested, noReveal)).toMatch(/reveal/);
    expect(matchStatements(requested, presented.slice(0, 2))).toMatch(/2 statements/);
    expect(matchStatements(requested, [presented[1]!, presented[0]!, presented[2]!])).toMatch(
      /about/,
    );
  });
});

describe('proof context', () => {
  const block = 'e12e2982b6b2e4d8f2f2cc47c1000260e6eeb7e4c2bba6e1d8f0b5a6f3c1d2e3';
  const parts = proofRequestParts(
    {
      kind: 'owner',
      binding: proofBinding(AGENT, WALLET, NONCE),
      applicationId: 'app-1',
      purpose: 'p',
      now: NOW,
    },
    policy,
  );
  const filled = (hash: string) => [
    { label: 'BlockHash' as const, context: BlockHash.fromHexString(hash) },
  ];

  it('matches when the proof repeats the request and names the anchor block', () => {
    expect(
      compareProofContext(
        parts.context,
        { given: [...parts.context.given].reverse(), requested: filled(block) },
        block,
      ),
    ).toBeUndefined();
  });

  it('refuses a proof made for another challenge or naming another block', () => {
    const other = proofRequestParts(
      {
        kind: 'owner',
        binding: proofBinding(AGENT, WALLET, 'cd'.repeat(32)),
        applicationId: 'app-1',
        purpose: 'p',
        now: NOW,
      },
      policy,
    );
    expect(
      compareProofContext(
        parts.context,
        { given: other.context.given, requested: filled(block) },
        block,
      ),
    ).toMatch(/differs/);
    expect(
      compareProofContext(
        parts.context,
        { given: parts.context.given, requested: filled('00'.repeat(32)) },
        block,
      ),
    ).toMatch(/different block/);
    expect(
      compareProofContext(parts.context, { given: parts.context.given, requested: [] }, block),
    ).toMatch(/requested/);
  });
});

describe('DIDs', () => {
  it('parses credential and identity provider DIDs on testnet', () => {
    const credId = 'a'.repeat(96);
    expect(parseCredentialDid(`did:ccd:testnet:cred:${credId}`)).toEqual({
      network: 'testnet',
      credId,
    });
    expect(parseIssuerDid('did:ccd:testnet:idp:4')).toEqual({ network: 'testnet', index: 4 });
    expect(parseCredentialDid('did:ccd:testnet:cred:xyz')).toBeUndefined();
    expect(parseIssuerDid('did:ccd:testnet:idp:-1')).toBeUndefined();
  });
});
