/**
 * Phase 0 network check: reads public testnet state through gRPC and the wallet proxy and
 * writes a snapshot to evidence/local/ (git-ignored). Uses no keys.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { AccountAddress, ContractAddress, CcdAmount } from '@concordium/web-sdk';
import { TokenId } from '@concordium/web-sdk/plt';
import { createGrpcClient, loadConfig } from '@kya-desk/kya-core';
import { evidenceDir, loadDotEnv, politePause } from '../lib/env.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);

const json = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);

async function main(): Promise<void> {
  const snapshot: Record<string, unknown> = {
    checkedAt: new Date().toISOString(),
    grpc: config.grpc,
  };

  const consensus = await client.getConsensusStatus();
  snapshot.consensus = {
    protocolVersion: consensus.protocolVersion,
    genesisBlock: consensus.genesisBlock.toString(),
    lastFinalizedBlockHeight: consensus.lastFinalizedBlockHeight,
    lastFinalizedTime: consensus.lastFinalizedTime?.toISOString(),
  };
  console.log(
    `gRPC ${config.grpc.host}:${config.grpc.port} tls=${config.grpc.tls}: protocol ${consensus.protocolVersion}, finalized height ${consensus.lastFinalizedBlockHeight}`,
  );

  const ips = [];
  for await (const ip of client.getIdentityProviders()) {
    ips.push({ ipIdentity: ip.ipIdentity, name: ip.ipDescription.name, url: ip.ipDescription.url });
  }
  snapshot.identityProvidersOnChain = ips;
  console.log(
    `Identity providers on chain: ${ips.map((i) => `${i.ipIdentity}=${i.name}`).join('; ')}`,
  );

  const ars = [];
  for await (const ar of client.getAnonymityRevokers()) {
    ars.push({ arIdentity: ar.arIdentity, name: ar.arDescription.name });
  }
  snapshot.anonymityRevokersOnChain = ars;
  console.log(`Anonymity revokers on chain: ${ars.length}`);

  await politePause();
  const ipInfoRes = await fetch(`${config.walletProxyUrl}/v1/ip_info`);
  const ipInfo = (await ipInfoRes.json()) as Array<{
    ipInfo: { ipIdentity: number; ipDescription: { name: string } };
    arsInfos: Record<string, unknown>;
    metadata: { issuanceStart: string; recoveryStart?: string };
  }>;
  snapshot.walletProxyIdentityProviders = ipInfo.map((e) => ({
    ipIdentity: e.ipInfo.ipIdentity,
    name: e.ipInfo.ipDescription.name,
    issuanceStart: e.metadata.issuanceStart,
    recoveryStart: e.metadata.recoveryStart,
    anonymityRevokers: Object.keys(e.arsInfos).length,
  }));

  const tokens: string[] = [];
  for await (const id of client.getTokenList()) tokens.push(id.toString());
  snapshot.tokens = tokens;
  const ours = tokens.find((t) => t.toLowerCase() === config.token.id.toLowerCase());
  console.log(`PLTs on testnet (${tokens.length}): ${tokens.join(', ')}`);
  console.log(ours ? `${config.token.id} EXISTS` : `${config.token.id} not issued yet`);

  const tokenDetails: Record<string, unknown> = {};
  for (const id of [ours, tokens.find((t) => t.toLowerCase() === 'eudemo')].filter(
    (t): t is string => t !== undefined,
  )) {
    const info = await client.getTokenInfo(TokenId.fromString(id));
    tokenDetails[id] = info;
  }
  snapshot.tokenDetails = tokenDetails;

  const issuer = await client.getAccountInfo(
    AccountAddress.fromBase58(config.token.governanceAccount),
  );
  snapshot.governanceAccount = {
    address: issuer.accountAddress.address,
    balanceCcd: CcdAmount.toCcd(issuer.accountAmount).toString(),
    credentials: Object.keys(issuer.accountCredentials).length,
    threshold: issuer.accountThreshold,
    tokens: issuer.accountTokens,
  };
  console.log(
    `Governance account ${issuer.accountAddress.address}: ${CcdAmount.toCcd(issuer.accountAmount).toString()} CCD, ${Object.keys(issuer.accountCredentials).length} credential(s), threshold ${issuer.accountThreshold}`,
  );

  const registry = ContractAddress.create(
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const instance = await client.getInstanceInfo(registry);
  snapshot.registryInstance = {
    address: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
    name: instance.name.value,
    owner: instance.owner.address,
    sourceModule: instance.sourceModule.moduleRef,
    version: instance.version,
    methods: instance.methods.map((m) => m.value),
  };
  console.log(
    `Registry <${config.registry.contract.index},${config.registry.contract.subindex}>: ${instance.name.value}, ${instance.methods.length} entrypoints`,
  );

  const dir = evidenceDir('local');
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/network-check.json`;
  writeFileSync(file, json(snapshot) + '\n');
  console.log(`Snapshot written to ${file}`);
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
