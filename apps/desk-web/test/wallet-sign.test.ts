/**
 * The Browser Wallet path, end to end without a browser: the page hands the wallet exactly the
 * challenge string the Desk issued, a signature in the wallet's shape (made with the SDK's
 * signMessage, the same account-message prefix the wallet uses) is forwarded unchanged to
 * /kya/complete, and it passes the Desk's own wallet.challenge check (kya-core
 * verifyAccountMessage + walletChallengeCheck, as apps/desk/src/services.ts and desk.ts call them).
 * A throwaway key made here; no real key is read.
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  TESTNET_ACCOUNTS,
  challengeMessage,
  loadAccountKey,
  signAccountMessage,
  verifyAccountMessage,
  walletChallengeCheck,
} from '@kya-desk/kya-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.js';
import { signChallengeInWallet, signatureForDesk } from '../src/apply.js';
import type { BrowserWallet } from '../src/apply.js';

// The address is only a label here: the fake node below gives it the throwaway key.
const WALLET = TESTNET_ACCOUNTS['agent-c'];
const OTHER = TESTNET_ACCOUNTS['agent-a'];

function throwawayKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const signKey = Buffer.from(
    privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32),
  ).toString('hex');
  const verifyKey = Buffer.from(
    publicKey.export({ format: 'der', type: 'spki' }).subarray(-32),
  ).toString('hex');
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-wallet-test-')), 'key.export');
  const exportJson = {
    type: 'kya-desk-testnet-account',
    v: 0,
    environment: 'testnet',
    value: {
      address: WALLET,
      credentials: { 0: '00'.repeat(48) },
      accountKeys: {
        threshold: 1,
        keys: { 0: { threshold: 1, keys: { 0: { signKey, verifyKey } } } },
      },
    },
  };
  writeFileSync(file, JSON.stringify(exportJson), { mode: 0o600 });
  const key = loadAccountKey(file);
  lastAddress = key.address;
  return { key, privateKey, verifyKey };
}

let lastAddress: unknown;
const loadAddress = () => lastAddress;

/** The node client the Desk passes to verifyAccountMessage. */
type NodeClient = Parameters<typeof verifyAccountMessage>[0];

/** A node that knows one account, WALLET, with one credential holding `verifyKey`. */
function fakeNode(verifyKey: string): NodeClient {
  return {
    getAccountInfo: () =>
      Promise.resolve({
        accountAddress: loadAddress(),
        accountThreshold: 1,
        accountCredentials: {
          0: {
            v: 0,
            value: {
              type: 'normal',
              contents: {
                credentialPublicKeys: {
                  threshold: 1,
                  keys: { 0: { schemeId: 'Ed25519', verifyKey } },
                },
              },
            },
          },
        },
      }),
  } as unknown as NodeClient;
}

/** The challenge as the Desk issues it (POST /kya/apply): challengeMessage of its fields. */
const challenge = {
  agentId: 'a106000000000000',
  agentWallet: WALLET,
  deskNonce: 'cd'.repeat(32),
  expiresAt: '2026-12-05T06:30:00.000Z',
};
const app = {
  applicationId: 'app-0123456789abcdef',
  agentWallet: WALLET,
  challenge: { message: challengeMessage(challenge), expiresAt: challenge.expiresAt },
};

/** A wallet that signs with the SDK, and answers across the extension boundary as JSON. */
function fakeWallet(
  key: ReturnType<typeof throwawayKey>['key'],
  selected: string | undefined,
  shape: (sig: unknown) => unknown = (s) => s,
) {
  const asked: Array<{ account: string; message: string }> = [];
  const wallet: BrowserWallet = {
    requestAccounts: () => Promise.resolve([WALLET, OTHER]),
    getMostRecentlySelectedAccount: () => Promise.resolve(selected),
    signMessage: async (account, message) => {
      asked.push({ account, message });
      const sig = await signAccountMessage(key.address, message, key.signer);
      return shape(JSON.parse(JSON.stringify(sig)));
    },
  };
  return { wallet, asked };
}

async function deskCheck(verifyKey: string, walletSignature: unknown) {
  // What the Desk does at /kya/complete: verify against the challenge it issued.
  const result = await verifyAccountMessage(
    fakeNode(verifyKey),
    WALLET,
    challengeMessage(challenge),
    walletSignature,
  );
  return walletChallengeCheck('open', result, WALLET);
}

afterEach(() => vi.unstubAllGlobals());

describe('Browser Wallet signing', () => {
  it('hands the wallet the exact challenge, forwards the signature, and passes wallet.challenge', async () => {
    const { key, verifyKey } = throwawayKey();
    const { wallet, asked } = fakeWallet(key, WALLET);
    const signed = await signChallengeInWallet(wallet, app);
    expect(signed.ok).toBe(true);
    expect(asked).toEqual([{ account: WALLET, message: app.challenge.message }]);
    expect(asked[0]!.message).toBe(challengeMessage(challenge));

    // The page forwards it to /kya/complete unchanged.
    const posted: unknown[] = [];
    vi.stubGlobal('fetch', (url: string, init: { body: string }) => {
      expect(url).toBe('/api/kya/complete');
      posted.push(JSON.parse(init.body));
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false, status: 400, error: 'stub' }), { status: 400 }),
      );
    });
    await api
      .complete(app.applicationId, signed.ok ? signed.signature : undefined)
      .catch(() => undefined);
    expect(posted).toEqual([
      { applicationId: app.applicationId, walletSignature: signed.ok ? signed.signature : null },
    ]);

    const check = await deskCheck(
      verifyKey,
      (posted[0] as { walletSignature: unknown }).walletSignature,
    );
    expect(check).toMatchObject({ id: 'wallet.challenge', passed: true });
  });

  it('uses the standard account-message prefix: sha256(address ‖ 8 zero bytes ‖ message)', async () => {
    const { key, privateKey } = throwawayKey();
    const sdk = (await signAccountMessage(
      key.address,
      app.challenge.message,
      key.signer,
    )) as Record<number, Record<number, string>>;
    const digest = createHash('sha256')
      .update(Buffer.from(key.address.decodedAddress))
      .update(Buffer.alloc(8))
      .update(Buffer.from(app.challenge.message, 'utf8'))
      .digest();
    const byHand = sign(
      null,
      digest,
      createPrivateKey(privateKey.export({ format: 'pem', type: 'pkcs8' })),
    ).toString('hex');
    expect(sdk[0]![0]).toBe(byHand);
  });

  it('refuses a signature made without the prefix, or over another challenge', async () => {
    const { verifyKey, privateKey, key } = throwawayKey();
    const raw = sign(null, Buffer.from(app.challenge.message, 'utf8'), privateKey).toString('hex');
    expect(await deskCheck(verifyKey, { 0: { 0: raw } })).toMatchObject({ passed: false });
    const other = challengeMessage({ ...challenge, deskNonce: 'ef'.repeat(32) });
    const sig = await signAccountMessage(key.address, other, key.signer);
    expect(await deskCheck(verifyKey, JSON.parse(JSON.stringify(sig)))).toMatchObject({
      passed: false,
    });
  });

  it('signs nothing when the wallet has another account selected, and says which to select', async () => {
    const { key } = throwawayKey();
    for (const selected of [OTHER, undefined]) {
      const { wallet, asked } = fakeWallet(key, selected);
      const r = await signChallengeInWallet(wallet, app);
      expect(r).toMatchObject({ ok: false });
      expect(r.ok ? '' : r.error).toContain(`Select the agent wallet ${WALLET}`);
      expect(asked).toEqual([]);
    }
  });

  it('accepts upper-case hex (same bytes) and refuses any other shape before the Desk sees it', async () => {
    const { key, verifyKey } = throwawayKey();
    const upper = (s: unknown): unknown =>
      JSON.parse(JSON.stringify(s), (_k, v: unknown): unknown =>
        typeof v === 'string' ? v.toUpperCase() : v,
      );
    const signed = await signChallengeInWallet(fakeWallet(key, WALLET, upper).wallet, app);
    expect(signed.ok).toBe(true);
    expect(await deskCheck(verifyKey, signed.ok ? signed.signature : null)).toMatchObject({
      passed: true,
    });

    const flat = await signChallengeInWallet(
      fakeWallet(key, WALLET, (s) => (s as Record<string, Record<string, string>>)['0']!['0'])
        .wallet,
      app,
    );
    expect(flat).toMatchObject({ ok: false, error: /unexpected shape/ });
    expect(signatureForDesk({ 0: { 0: 'zz' } })).toBeUndefined();
  });
});
