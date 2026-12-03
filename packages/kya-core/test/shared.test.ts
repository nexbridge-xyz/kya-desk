import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  decodeMemo,
  decodeMemoHex,
  isNonce,
  keysDir,
  memoBytes,
  newNonce,
} from '../src/index.js';

describe('shared helpers', () => {
  it('round-trips a 402 nonce through its CBOR memo', () => {
    const nonce = newNonce();
    expect(isNonce(nonce)).toBe(true);
    expect(decodeMemo(memoBytes(nonce))).toBe(nonce);
    expect(decodeMemoHex(Buffer.from(memoBytes(nonce)).toString('hex'))).toBe(nonce);
    expect(decodeMemoHex('zz')).toBeUndefined();
  });

  it('refuses a key directory inside the repository', () => {
    expect(() => keysDir({ KYA_KEYS_DIR: path.join(REPO_ROOT, 'keys') })).toThrow(/Refusing/);
    expect(keysDir({ KYA_KEYS_DIR: '/tmp/kya-keys' })).toBe('/tmp/kya-keys');
  });

  it('names the agents by their registered wallets', () => {
    expect(TESTNET_AGENTS.buyer.wallet).toBe(TESTNET_ACCOUNTS['agent-a']);
    expect(TESTNET_AGENTS.seller.wallet).toBe(TESTNET_ACCOUNTS.seller);
  });
});
