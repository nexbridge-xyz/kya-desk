import { readFileSync, statSync } from 'node:fs';
import { AccountAddress, buildAccountSigner, parseWallet } from '@concordium/web-sdk';
import type { AccountSigner } from '@concordium/web-sdk';

/**
 * A loaded account key. The private key stays inside `signer`; nothing here exposes it.
 * File format: the Concordium wallet key export (`type`, `v`, `environment`, `value.accountKeys`,
 * `value.credentials`, `value.address`), as written by the Browser Wallet's "Export private key"
 * and by scripts/src/accounts/create.ts. Parsed with @concordium/web-sdk `parseWallet`.
 */
export interface AccountKey {
  address: AccountAddress.Type;
  /** Public key of credential 0, key 0 (hex). */
  verifyKey: string;
  /** "testnet" or "mainnet" as written in the export. */
  environment: string;
  signer: AccountSigner;
}

/** Loads a key export. Refuses files readable by others and anything that is not a testnet key. */
export function loadAccountKey(file: string): AccountKey {
  const mode = statSync(file).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(`${file} has mode ${mode.toString(8)}; run: chmod 600 "${file}"`);
  }
  const wallet = parseWallet(readFileSync(file, 'utf8'));
  if (wallet.environment.toLowerCase() !== 'testnet') {
    throw new Error(`${file} is a "${wallet.environment}" key. KYA Desk uses testnet keys only.`);
  }
  const key0 = wallet.value.accountKeys.keys[0]?.keys[0];
  if (!key0) throw new Error(`${file} has no key 0 for credential 0`);
  return {
    address: AccountAddress.fromBase58(wallet.value.address),
    verifyKey: key0.verifyKey,
    environment: wallet.environment,
    signer: buildAccountSigner(wallet),
  };
}
