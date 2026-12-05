/**
 * Deploys the KYAJPY CIS-2 fallback contract and runs the issuer's first steps on it (runbook,
 * route 2, steps 2 and 3). Only after Jack's explicit OK: nothing is deployed before the 12/5
 * decision.
 *
 *   pnpm cis2:deploy --metadata-url <url>             # dry run: reads, prints the plan
 *   pnpm cis2:deploy --metadata-url <url> --execute   # deploys, inits, mints, allow-lists
 *
 * 1. the built module (contracts/kyajpy-cis2/concordium-out/module.wasm.v1, from
 *    `cargo concordium build`) and its module reference; deployed by desk-ops unless the chain
 *    already has it;
 * 2. `init` signed by the issuer key: the issuer is the sender, fixed for the contract's life;
 * 3. the issuer mints the initial supply (default 10,000,000.00) to itself and adds itself to the
 *    allow list.
 * Prints the KYA_CIS2_CONTRACT value for the Desk and the switch tool, and writes
 * evidence/cis2-deploy.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CcdAmount,
  ContractName,
  Energy,
  ModuleReference,
  Parameter,
  Transaction,
  TransactionEventTag,
  TransactionExpiry,
  TransactionKindString,
  TransactionSummaryType,
  calculateModuleReference,
  versionedModuleSourceFromBuffer,
} from '@concordium/web-sdk';
import {
  REPO_ROOT,
  createGrpcClient,
  explorerLinks,
  keysDir,
  loadAccountKey,
  loadConfig,
  loadDotEnv,
  parseAmount,
  signSendWait,
  toDecimalString,
} from '@kya-desk/kya-core';
import type { TxRef } from '@kya-desk/kya-core';
import { encodeInitParams } from './codec.js';
import { Cis2Rail } from './rail.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const client = createGrpcClient(config.grpc);
  const links = explorerLinks(config.explorer.ccdExplorer);
  const execute = process.argv.includes('--execute');
  const metadataUrl = arg('metadata-url');
  if (!metadataUrl || !/^https:\/\//.test(metadataUrl)) {
    throw new Error('--metadata-url https://… is required (the token metadata JSON)');
  }
  const supply = parseAmount(arg('supply') ?? '10000000', config.token.decimals);
  const file = path.resolve(
    REPO_ROOT,
    arg('module') ?? 'contracts/kyajpy-cis2/concordium-out/module.wasm.v1',
  );
  const raw = readFileSync(file);
  const source = versionedModuleSourceFromBuffer(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  );
  const moduleRef = calculateModuleReference(source);
  const refHex = ModuleReference.toHexString(moduleRef);
  const onChain = await client.getModuleSource(moduleRef).then(
    () => true,
    () => false,
  );
  const out: Record<string, unknown> = {
    network: config.network,
    mode: execute ? 'execute' : 'dry run',
    at: new Date().toISOString(),
    module: { file: path.relative(REPO_ROOT, file), bytes: raw.length, ref: refHex, onChain },
    metadataUrl,
    supply: toDecimalString(supply, config.token.decimals),
  };
  console.log(
    `1. module ${refHex} (${raw.length} bytes): ${onChain ? 'already on chain' : 'to deploy'}`,
  );
  console.log(
    `2. init kyajpy_cis2 by the issuer ${config.token.governanceAccount}, metadata ${metadataUrl}`,
  );
  console.log(
    `3. mint ${toDecimalString(supply, config.token.decimals)} to the issuer, then allow-list the issuer`,
  );
  if (!execute) {
    console.log('Dry run: nothing sent. Only with Jack’s OK: add --execute.');
    return;
  }

  const save = () =>
    writeFileSync(
      path.join(REPO_ROOT, 'evidence', 'cis2-deploy.json'),
      `${JSON.stringify(out, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`,
    );
  const deskOps = loadAccountKey(path.join(keysDir(), 'desk-ops.export'));
  const issuer = loadAccountKey(path.join(keysDir(), 'issuer.export'));
  if (issuer.address.address !== config.token.governanceAccount) {
    throw new Error('the issuer key is not the configured governance account');
  }
  const txs: Record<string, TxRef> = {};
  out.txs = txs;

  if (!onChain) {
    const { nonce } = await client.getNextAccountNonce(deskOps.address);
    const tx = Transaction.deployModule({ source: Uint8Array.from(raw) })
      .addMetadata({ sender: deskOps.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
      .build();
    txs.deployModule = (await signSendWait(client, tx, deskOps.signer, links)).ref;
    console.log(`deployModule: ${txs.deployModule.outcome} ${txs.deployModule.explorerUrl}`);
    if (txs.deployModule.outcome !== 'success') return void save();
  }

  const { nonce } = await client.getNextAccountNonce(issuer.address);
  const init = Transaction.initContract(
    {
      amount: CcdAmount.zero(),
      moduleRef,
      initName: ContractName.fromString('kyajpy_cis2'),
      param: Parameter.fromBuffer(
        (({ buffer, byteOffset, byteLength }) =>
          buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer)(
          encodeInitParams(metadataUrl),
        ),
      ),
    },
    Energy.create(20_000n),
  )
    .addMetadata({ sender: issuer.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
    .build();
  const initResult = await signSendWait(client, init, issuer.signer, links);
  txs.init = initResult.ref;
  console.log(`init: ${txs.init.outcome} ${txs.init.explorerUrl}`);
  const s = initResult.summary;
  const event =
    s.type === TransactionSummaryType.AccountTransaction &&
    s.transactionType === TransactionKindString.InitContract
      ? s.contractInitialized
      : undefined;
  if (
    txs.init.outcome !== 'success' ||
    !event ||
    event.tag !== TransactionEventTag.ContractInitialized
  ) {
    return void save();
  }
  const contract = event.address;
  out.contract = { index: contract.index.toString(), subindex: contract.subindex.toString() };
  console.log(
    `contract <${contract.index},${contract.subindex}>: KYA_CIS2_CONTRACT="${contract.index},${contract.subindex}"`,
  );

  const rail = new Cis2Rail({ client, links, contract, account: issuer });
  txs.mint = await rail.mint(supply);
  console.log(`mint: ${txs.mint.outcome} ${txs.mint.explorerUrl}`);
  txs.allowIssuer = await rail.allow(issuer.address.address);
  console.log(`allow issuer: ${txs.allowIssuer.outcome} ${txs.allowIssuer.explorerUrl}`);
  out.after = {
    info: await rail.info(),
    treasury: toDecimalString(await rail.balanceOf(issuer.address.address), config.token.decimals),
    issuerAllowed: await rail.isAllowed(issuer.address.address),
  };
  save();
  if (Object.values(txs).some((t) => t.outcome !== 'success')) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
