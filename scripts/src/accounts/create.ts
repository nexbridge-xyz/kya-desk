/**
 * Creates the demo identities and accounts on testnet without a wallet app and stores their keys
 * under ~/.kya-desk/keys (mode 600). Idempotent: anything that already exists is reused.
 *
 *   pnpm accounts:create            create what is missing
 *   pnpm accounts:create --explore [--ip <index>]
 *                                   read an identity provider's form only (throwaway seed, nothing stored)
 *
 * Prints addresses and transaction hashes only, never a key or seed phrase.
 */
import { existsSync } from 'node:fs';
import { generateMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import {
  AccountAddress,
  ConcordiumHdWallet,
  TransactionExpiry,
  TransactionHash,
  createCredentialPayload,
  getAccountAddress,
  parseWallet,
  serializeCredentialDeploymentPayload,
  signCredentialTransaction,
} from '@concordium/web-sdk';
import type {
  CryptographicParameters,
  IdentityObjectV1,
  Versioned,
  WalletExportFormat,
} from '@concordium/web-sdk';
import { createGrpcClient, loadConfig } from '@kya-desk/kya-core';
import { loadDotEnv } from '../lib/env.js';
import {
  ensureKeysDir,
  identityPath,
  keyExportPath,
  readSecretJson,
  writeSecretJson,
} from '../lib/keystore.js';
import { issueTestnetIdentity } from './identity.js';
import type { IdentityProviderEntry } from './identity.js';
import { IDENTITIES, IDENTITY_PROVIDER_INDEX } from './roles.js';
import type { IdentitySpec } from './roles.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);
const explore = process.argv.includes('--explore');
const ipArg = process.argv.indexOf('--ip');
const exploreIp = ipArg > 0 ? Number(process.argv[ipArg + 1]) : IDENTITY_PROVIDER_INDEX;

interface IdentityFile {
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

const seedHexOf = (mnemonic: string): string =>
  Buffer.from(mnemonicToSeedSync(mnemonic)).toString('hex');

const identityExpiry = (): string => {
  const d = new Date();
  return `${d.getUTCFullYear() + 1}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** /v2/ip_info lists personal and company identity providers (wallet-proxy README). */
async function loadProvider(index: number): Promise<IdentityProviderEntry> {
  const res = await fetch(`${config.walletProxyUrl}/v2/ip_info`);
  if (!res.ok) throw new Error(`wallet proxy ip_info: HTTP ${res.status}`);
  const all = (await res.json()) as IdentityProviderEntry[];
  const ip = all.find((e) => e.ipInfo.ipIdentity === index);
  if (!ip) throw new Error(`identity provider ${index} not offered by the wallet proxy`);
  return ip;
}

async function ensureIdentity(
  spec: IdentitySpec,
  provider: IdentityProviderEntry,
  globalContext: CryptographicParameters,
): Promise<IdentityFile> {
  const file = identityPath(spec.name);
  let identity: IdentityFile;
  if (existsSync(file)) {
    identity = readSecretJson<IdentityFile>(file);
  } else {
    identity = {
      version: 1,
      name: spec.name,
      network: 'Testnet',
      note: 'Testnet only. Invented attributes. Never import into a mainnet wallet.',
      mnemonic: generateMnemonic(wordlist, 256),
      identityProvider: provider.ipInfo.ipIdentity,
      identityIndex: 0,
      createdAt: new Date().toISOString(),
    };
    // Persist the seed before talking to the identity provider, so a crash cannot lose it.
    writeSecretJson(file, identity);
  }
  if (identity.idObject) {
    console.log(`[${spec.name}] identity already issued`);
    return identity;
  }
  console.log(`[${spec.name}] requesting a ${spec.kind} testnet identity`);
  const result = await issueTestnetIdentity({
    provider,
    globalContext,
    seedHex: seedHexOf(identity.mnemonic),
    identityIndex: identity.identityIndex,
    attributes: spec.attributes,
    expiry: identityExpiry(),
    log: (line) => console.log(`[${spec.name}] ${line}`),
  });
  if (result.kind !== 'issued') throw new Error('unexpected explore result');
  identity = {
    ...identity,
    idObject: result.idObject,
    arThreshold: result.arThreshold,
    issuedAt: new Date().toISOString(),
  };
  writeSecretJson(file, identity, true);
  const attrs = Object.keys(result.idObject.value.attributeList.chosenAttributes);
  console.log(
    `[${spec.name}] identity issued: valid to ${result.idObject.value.attributeList.validTo}, max accounts ${result.idObject.value.attributeList.maxAccounts}, attributes ${attrs.join(', ')}`,
  );
  return identity;
}

async function accountExists(address: string): Promise<boolean> {
  try {
    await client.getAccountInfo(AccountAddress.fromBase58(address));
    return true;
  } catch {
    return false;
  }
}

async function ensureAccount(
  role: string,
  credNumber: number,
  identity: IdentityFile,
  provider: IdentityProviderEntry,
  globalContext: CryptographicParameters,
): Promise<{ role: string; address: string; txHash?: string }> {
  const exportFile = keyExportPath(role);
  if (existsSync(exportFile)) {
    const existing = readSecretJson<WalletExportFormat>(exportFile);
    if (await accountExists(existing.value.address)) {
      console.log(`[${role}] account exists: ${existing.value.address}`);
      return { role, address: existing.value.address };
    }
    throw new Error(`${exportFile} exists but its account is not on chain; inspect it by hand`);
  }
  if (!identity.idObject) throw new Error(`[${role}] identity ${identity.name} is not issued`);

  const seedAsHex = seedHexOf(identity.mnemonic);
  const wallet = ConcordiumHdWallet.fromHex(seedAsHex, 'Testnet');
  const ipIndex = identity.identityProvider;
  const signKey = wallet
    .getAccountSigningKey(ipIndex, identity.identityIndex, credNumber)
    .toString('hex');
  const verifyKey = wallet
    .getAccountPublicKey(ipIndex, identity.identityIndex, credNumber)
    .toString('hex');

  const expiry = TransactionExpiry.futureMinutes(10);
  const payload = createCredentialPayload(
    {
      ipInfo: provider.ipInfo,
      arsInfos: provider.arsInfos,
      globalContext,
      idObject: identity.idObject.value,
      revealedAttributes: [],
      seedAsHex,
      net: 'Testnet',
      identityIndex: identity.identityIndex,
      credNumber,
    },
    expiry,
  );
  const credId = payload.unsignedCdi.credId;
  const address = getAccountAddress(credId);
  const signature = await signCredentialTransaction(payload, signKey);
  const raw = serializeCredentialDeploymentPayload([signature], payload);
  const txHash = await client.sendCredentialDeploymentTransaction(raw, expiry);
  console.log(`[${role}] credential deployment sent: ${TransactionHash.toHexString(txHash)}`);
  const outcome = await client.waitForTransactionFinalization(txHash, 180_000);
  const summary = outcome.summary as { type?: string; address?: AccountAddress.Type };
  if (summary.type !== 'accountCreation') {
    throw new Error(
      `[${role}] credential deployment did not create an account (${String(summary.type)})`,
    );
  }

  const exportJson: WalletExportFormat = {
    type: 'kya-desk-testnet-account',
    v: 0,
    environment: 'testnet',
    value: {
      address: address.address,
      credentials: { 0: credId },
      accountKeys: {
        threshold: 1,
        keys: { 0: { threshold: 1, keys: { 0: { signKey, verifyKey } } } },
      },
    },
  };
  // Round-trip through the SDK parser so every export we write is one the SDK accepts.
  parseWallet(JSON.stringify(exportJson));
  writeSecretJson(exportFile, exportJson);
  console.log(`[${role}] account created: ${address.address} (key saved, mode 600)`);
  return { role, address: address.address, txHash: TransactionHash.toHexString(txHash) };
}

async function main(): Promise<void> {
  const globalContext = await client.getCryptographicParameters();

  if (explore) {
    const provider = await loadProvider(exploreIp);
    const throwaway = seedHexOf(generateMnemonic(wordlist, 256));
    const result = await issueTestnetIdentity({
      provider,
      globalContext,
      seedHex: throwaway,
      identityIndex: 0,
      attributes: {},
      expiry: identityExpiry(),
      explore: true,
      log: (line) => console.log(`[explore] ${line}`),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const provider = await loadProvider(IDENTITY_PROVIDER_INDEX);
  ensureKeysDir();
  const created: Array<{ role: string; address: string; txHash?: string }> = [];
  for (const spec of IDENTITIES) {
    const identity = await ensureIdentity(spec, provider, globalContext);
    for (const account of spec.accounts) {
      created.push(
        await ensureAccount(account.role, account.credNumber, identity, provider, globalContext),
      );
    }
  }
  console.log('\nrole      address');
  for (const c of created)
    console.log(`${c.role.padEnd(9)} ${c.address}${c.txHash ? `  tx ${c.txHash}` : ''}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
