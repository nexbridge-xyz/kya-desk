import { mnemonicToSeedSync } from '@scure/bip39';
import type { IdentityObjectV1, Versioned } from '@concordium/web-sdk';
import { identityPath, readSecretJson } from './keystore.js';

/**
 * A demo identity as stored under ~/.kya-desk/keys/identities (mode 600): the seed phrase that
 * stands in for the owner's wallet, and the identity object issued by the testnet identity
 * provider. Only scripts that play the owner's or operator's side read these files; the Desk
 * process never does.
 */
export interface IdentityFile {
  version: 1;
  name: string;
  network: 'Testnet';
  note: string;
  mnemonic: string;
  identityProvider: number;
  identityIndex: number;
  arThreshold?: number;
  idObject?: Versioned<IdentityObjectV1>;
  createdAt: string;
  issuedAt?: string;
}

export const seedHexOf = (mnemonic: string): string =>
  Buffer.from(mnemonicToSeedSync(mnemonic)).toString('hex');

/** Reads an issued identity. Refuses files readable by others. */
export function readIssuedIdentity(
  name: string,
): IdentityFile & { idObject: Versioned<IdentityObjectV1> } {
  const identity = readSecretJson<IdentityFile>(identityPath(name));
  if (!identity.idObject) throw new Error(`identity ${name} has not been issued yet`);
  return identity as IdentityFile & { idObject: Versioned<IdentityObjectV1> };
}
