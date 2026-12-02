/**
 * Dumps the embedded schema of the testnet Agent Registry (CIS-8004) contract as readable
 * JSON templates per entrypoint. Uses no keys. Output: evidence/phase0/cis8004-schema.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  ContractAddress,
  displayTypeSchemaTemplate,
  parseRawModuleSchema,
  serializeSchemaType,
} from '@concordium/web-sdk';
import type { SchemaType } from '@concordium/web-sdk';
import { createGrpcClient, loadConfig } from '@kya-desk/kya-core';
import { evidenceDir, loadDotEnv } from '../lib/env.js';

loadDotEnv();
const config = loadConfig();
const client = createGrpcClient(config.grpc);

const template = (t: SchemaType | undefined): unknown => {
  if (t === undefined) return null;
  const text = displayTypeSchemaTemplate(serializeSchemaType(t).buffer as ArrayBuffer);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

async function main(): Promise<void> {
  const address = ContractAddress.create(
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const instance = await client.getInstanceInfo(address);
  const raw = await client.getEmbeddedSchema(instance.sourceModule);
  if (!raw) throw new Error('The registry module has no embedded schema');
  const parsed = parseRawModuleSchema(raw);
  const out: Record<string, unknown> = {
    contract: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
    moduleRef: instance.sourceModule.moduleRef,
    schemaVersion: parsed.version,
    contracts: {},
  };
  const contracts = out.contracts as Record<string, unknown>;
  const contractMap = parsed.module.contracts as Map<string, unknown>;
  for (const [name, contract] of contractMap) {
    const c = contract as {
      event?: SchemaType;
      receive: Map<
        string,
        { parameter?: SchemaType; returnValue?: SchemaType; error?: SchemaType } | SchemaType
      >;
    };
    const receive: Record<string, unknown> = {};
    for (const [entry, fn] of c.receive) {
      if (
        fn &&
        typeof fn === 'object' &&
        ('parameter' in fn || 'returnValue' in fn || 'error' in fn)
      ) {
        receive[entry] = {
          parameter: template(fn.parameter),
          returnValue: template(fn.returnValue),
          error: template(fn.error),
        };
      } else {
        receive[entry] = { parameter: template(fn as SchemaType) };
      }
    }
    contracts[name] = { event: template(c.event), receive };
  }
  const dir = evidenceDir('phase0');
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/cis8004-schema.json`, JSON.stringify(out, null, 2) + '\n');
  console.log(
    `Schema v${parsed.version} for ${Object.keys(contracts).join(', ')} written to ${dir}/cis8004-schema.json`,
  );
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
