import { generateKeyPairSync } from 'node:crypto';
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { describe, expect, it } from 'vitest';
import {
  mandateHash,
  mandateMessage,
  parseMandate,
  signAccountMessage,
  verifySignedMandate,
  yen,
} from '../src/index.js';
import type { Mandate, MandateExpectation } from '../src/index.js';

const OWNER = '46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR';
const WALLET = '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63';
const STRANGER = '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o';
const NOW = new Date('2026-12-03T09:00:00.000Z');

/** An ed25519 key pair as raw hex, from Node's own crypto. */
function keyPair(): { privateHex: string; publicHex: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' });
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    privateHex: Buffer.from(pkcs8.subarray(-32)).toString('hex'),
    publicHex: Buffer.from(spki.subarray(-32)).toString('hex'),
  };
}

/** A client that knows one account: `address`, with one credential holding `publicHex`. */
function fakeClient(address: string, publicHex: string): ConcordiumGRPCClient {
  return {
    getAccountInfo: (requested: AccountAddress.Type) => {
      if (AccountAddress.toBase58(requested) !== address)
        return Promise.reject(new Error('not found'));
      return Promise.resolve({
        accountAddress: AccountAddress.fromBase58(address),
        accountThreshold: 1,
        accountCredentials: {
          0: {
            v: 0,
            value: {
              type: 'normal',
              contents: {
                credentialPublicKeys: {
                  threshold: 1,
                  keys: { 0: { schemeId: 'Ed25519', verifyKey: publicHex } },
                },
              },
            },
          },
        },
      });
    },
  } as unknown as ConcordiumGRPCClient;
}

const mandate = (over: Partial<Mandate> = {}): Mandate => ({
  version: 1,
  agentId: '8f06000000000000',
  agentWallet: WALLET,
  ownerAccount: OWNER,
  token: 'KYAJPY',
  balanceCap: '30000.00',
  dailyLoad: '10000.00',
  expiresAt: '2027-01-02T00:00:00.000Z',
  purpose: 'Pay for FX quotes',
  nonce: 'ab'.repeat(32),
  ...over,
});

const expectation = (over: Partial<MandateExpectation> = {}): MandateExpectation => ({
  agentId: '8f06000000000000',
  agentWallet: WALLET,
  ownerAccount: OWNER,
  limits: { balanceCap: yen(50_000), dailyLoad: yen(20_000), maxValidityMs: 90 * 86_400_000 },
  now: NOW,
  nonceUsed: () => false,
  ...over,
});

describe('mandate parsing', () => {
  it('accepts the canonical form and hashes its JCS text', () => {
    const parsed = parseMandate(mandate());
    expect(parsed.ok).toBe(true);
    expect(mandateMessage(mandate())).toBe(
      '{"agentId":"8f06000000000000","agentWallet":"' +
        WALLET +
        '","balanceCap":"30000.00","dailyLoad":"10000.00","expiresAt":"2027-01-02T00:00:00.000Z","nonce":"' +
        'ab'.repeat(32) +
        '","ownerAccount":"' +
        OWNER +
        '","purpose":"Pay for FX quotes","token":"KYAJPY","version":1}',
    );
    expect(mandateHash(mandate())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses extra or missing fields and non-canonical values', () => {
    expect(parseMandate({ ...mandate(), extra: 1 }).ok).toBe(false);
    const { nonce: _omit, ...missing } = mandate();
    expect(parseMandate(missing).ok).toBe(false);
    expect(parseMandate(mandate({ balanceCap: '30000' })).ok).toBe(false);
    expect(parseMandate(mandate({ balanceCap: '30000.001' })).ok).toBe(false);
    expect(parseMandate(mandate({ balanceCap: '-1.00' })).ok).toBe(false);
    expect(parseMandate(mandate({ expiresAt: '2027-01-02T00:00:00Z' })).ok).toBe(false);
    expect(parseMandate(mandate({ agentId: '1679' })).ok).toBe(false);
    expect(parseMandate(mandate({ agentWallet: 'nope' })).ok).toBe(false);
    expect(parseMandate(mandate({ purpose: '' })).ok).toBe(false);
    expect(parseMandate(mandate({ purpose: `a${String.fromCharCode(7)}b` })).ok).toBe(false);
    expect(parseMandate(mandate({ nonce: 'short' })).ok).toBe(false);
    expect(parseMandate({ ...mandate(), version: 2 }).ok).toBe(false);
  });
});

describe('signed mandate verification', () => {
  const keys = keyPair();
  const client = fakeClient(OWNER, keys.publicHex);
  const sign = (m: Mandate, as = OWNER, privateHex = keys.privateHex) =>
    signAccountMessage(
      AccountAddress.fromBase58(as),
      mandateMessage(m),
      buildBasicAccountSigner(privateHex),
    );

  it('passes when the registered owner signed a mandate within the limits', async () => {
    const m = mandate();
    const result = await verifySignedMandate(
      client,
      { mandate: m, signature: await sign(m) },
      expectation(),
    );
    expect(result.checks.map((c) => [c.id, c.passed])).toEqual([
      ['mandate.signature', true],
      ['mandate.matches', true],
      ['mandate.limits', true],
      ['mandate.notExpired', true],
    ]);
    expect(result.passed).toBe(true);
    expect(result.hash).toBe(mandateHash(m));
    expect(result.terms?.balanceCap).toBe(yen(30_000));
  });

  it('refuses a signature by another key, or over other terms', async () => {
    const m = mandate();
    const otherKey = await sign(m, OWNER, keyPair().privateHex);
    const r1 = await verifySignedMandate(
      client,
      { mandate: m, signature: otherKey },
      expectation(),
    );
    expect(r1.checks[0]).toMatchObject({ id: 'mandate.signature', passed: false });
    const tampered = await verifySignedMandate(
      client,
      { mandate: mandate({ balanceCap: '50000.00' }), signature: await sign(m) },
      expectation(),
    );
    expect(tampered.checks[0]?.passed).toBe(false);
    const garbage = await verifySignedMandate(
      client,
      { mandate: m, signature: { 0: { 0: 'zz' } } },
      expectation(),
    );
    expect(garbage.checks[0]?.passed).toBe(false);
  });

  it('checks the signature against the registered owner, not the account the document names', async () => {
    const m = mandate({ ownerAccount: STRANGER });
    const result = await verifySignedMandate(
      client,
      { mandate: m, signature: await sign(m) },
      expectation(),
    );
    expect(result.checks.find((c) => c.id === 'mandate.signature')?.passed).toBe(true);
    expect(result.checks.find((c) => c.id === 'mandate.matches')).toMatchObject({ passed: false });
    expect(result.passed).toBe(false);
  });

  it('refuses another agent or wallet, a reused nonce, limits above the tier and an expired mandate', async () => {
    const run = async (m: Mandate, e = expectation()) =>
      verifySignedMandate(client, { mandate: m, signature: await sign(m) }, e);
    const failed = async (m: Mandate, e?: MandateExpectation) =>
      (await run(m, e)).checks.filter((c) => !c.passed).map((c) => c.id);
    expect(await failed(mandate({ agentId: '9006000000000000' }))).toEqual(['mandate.matches']);
    expect(await failed(mandate({ agentWallet: STRANGER }))).toEqual(['mandate.matches']);
    expect(await failed(mandate(), expectation({ nonceUsed: () => true }))).toEqual([
      'mandate.matches',
    ]);
    const accepted = mandateHash(mandate());
    expect(await failed(mandate(), expectation({ hashUsed: (h) => h === accepted }))).toEqual([
      'mandate.matches',
    ]);
    expect(await failed(mandate(), expectation({ hashUsed: () => false }))).toEqual([]);
    expect(await failed(mandate({ balanceCap: '50000.01' }))).toEqual(['mandate.limits']);
    expect(await failed(mandate({ dailyLoad: '20000.01', balanceCap: '50000.00' }))).toEqual([
      'mandate.limits',
    ]);
    expect(await failed(mandate({ dailyLoad: '40000.00', balanceCap: '30000.00' }))).toEqual([
      'mandate.limits',
    ]);
    expect(await failed(mandate({ balanceCap: '0.00' }))).toEqual(['mandate.limits']);
    expect(await failed(mandate({ expiresAt: '2027-06-01T00:00:00.000Z' }))).toEqual([
      'mandate.limits',
    ]);
    expect(await failed(mandate({ expiresAt: '2026-12-01T00:00:00.000Z' }))).toEqual([
      'mandate.notExpired',
    ]);
  });

  it('reports a malformed mandate without throwing', async () => {
    const result = await verifySignedMandate(client, { mandate: 'nope' }, expectation());
    expect(result.passed).toBe(false);
    expect(result.checks).toHaveLength(4);
    expect(result.checks[0]?.detail).toMatch(/malformed/);
  });
});
