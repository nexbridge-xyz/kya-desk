/**
 * Checks key exports against the chain without sending a transaction and without printing a key:
 *   1. the file is mode 600, parses with the SDK, and is a testnet key;
 *   2. its public key equals the on-chain public key of credential 0, key 0;
 *   3. a message signed with it verifies against the on-chain account (SDK signMessage /
 *      verifyMessageSignature).
 *
 *   pnpm keys:check            all demo roles, plus issuer if ~/.kya-desk/keys/issuer.export exists
 *   pnpm keys:check issuer     one role
 */
import { existsSync } from 'node:fs';
import { signMessage, verifyMessageSignature } from '@concordium/web-sdk';
import { createGrpcClient, loadAccountKey, loadConfig } from '@kya-desk/kya-core';
import { loadDotEnv } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';
import { ALL_ROLES } from './roles.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);

async function check(role: string): Promise<boolean> {
  const file = keyExportPath(role);
  if (!existsSync(file)) {
    console.log(`MISSING ${role}: ${file} does not exist`);
    return false;
  }
  try {
    const key = loadAccountKey(file);
    const info = await client.getAccountInfo(key.address);
    const cred0 = info.accountCredentials[0]?.value.contents;
    const onChainKey = cred0?.credentialPublicKeys.keys[0];
    const onChainVerifyKey =
      onChainKey && typeof onChainKey === 'object' && 'verifyKey' in onChainKey
        ? onChainKey.verifyKey
        : undefined;
    if (onChainVerifyKey !== key.verifyKey) {
      console.log(
        `FAIL ${role} ${key.address.address}: public key differs from on-chain credential 0`,
      );
      return false;
    }
    const message = `kya-desk key check ${new Date().toISOString()}`;
    const signature = await signMessage(key.address, message, key.signer);
    const ok = await verifyMessageSignature(message, signature, info);
    console.log(
      `${ok ? 'OK  ' : 'FAIL'} ${role.padEnd(8)} ${key.address.address}  threshold ${info.accountThreshold}, credentials ${Object.keys(info.accountCredentials).length}${ok ? ', signature verifies on chain keys' : ', signature does not verify'}`,
    );
    return ok;
  } catch (err) {
    console.log(`FAIL ${role}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  const roles = arg
    ? [arg]
    : [...ALL_ROLES, ...(existsSync(keyExportPath('issuer')) ? ['issuer'] : [])];
  let allOk = true;
  for (const role of roles) allOk = (await check(role)) && allOk;
  if (!arg && !existsSync(keyExportPath('issuer'))) {
    console.log(`NOTE issuer: ${keyExportPath('issuer')} not provided yet`);
  }
  if (!allOk) process.exitCode = 1;
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
