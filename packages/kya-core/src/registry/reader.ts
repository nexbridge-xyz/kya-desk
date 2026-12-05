/**
 * Read-only access to the Agent Registry (CIS-8004) contract through gRPC `invokeContract`.
 * Parameters and return values are (de)serialized with the schema embedded in the contract
 * module, so the field names below are the contract's own (see evidence/phase0/cis8004-schema.json).
 */
import {
  AccountAddress,
  ContractAddress,
  ContractName,
  EntrypointName,
  ReceiveName,
  ReturnValue,
  deserializeReceiveReturnValue,
  serializeUpdateContractParameters,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import type { RegistryAgent } from '../types.js';

/** Lowercase hex of some bytes, without Buffer (the reader also runs in browsers). */
const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const CIS8004_CONTRACT_NAME = ContractName.fromString('CIS-8004');
const CONTRACT_NAME = CIS8004_CONTRACT_NAME;

/**
 * CIS-8004 rejection error codes, from the standard's "Rejection errors" table
 * (proposals.concordium.com/CIS/cis-8004.html). Checked live: an unauthorized setAgentURI
 * rejects with -7201 and a bad setAgentWallet proof with -7212.
 */
export const CIS8004_ERROR_CODES: Readonly<Record<number, string>> = {
  [-7200]: 'AgentNotFound',
  [-7201]: 'Unauthorized',
  [-7202]: 'AgentRevoked',
  [-7204]: 'ExternalReferenceTaken',
  [-7206]: 'InvalidExternalReference',
  [-7208]: 'InvalidMetadata',
  [-7211]: 'ReservedKey',
  [-7212]: 'InvalidAgentWalletProof',
  [-7213]: 'InvalidTransfer',
};

export function nameCis8004Error(code: number): string | undefined {
  return CIS8004_ERROR_CODES[code];
}

/** A contract view that the contract itself rejected (e.g. AgentNotFound) or that failed to run. */
export class RegistryViewError extends Error {
  constructor(
    readonly entrypoint: string,
    readonly reason: unknown,
  ) {
    super(
      `${entrypoint} failed: ${JSON.stringify(reason, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))}`,
    );
  }

  /** True when the contract rejected the call (as opposed to a node or parameter error). */
  get isRejection(): boolean {
    const r = this.reason as { tag?: string } | undefined;
    return r?.tag === 'RejectedReceive';
  }
}

type OptionJson<T> = { None: [] } | { Some: [T] };
const unwrap = <T>(o: OptionJson<T> | undefined): T | undefined =>
  o && 'Some' in o ? o.Some[0] : undefined;

/** Raw agent record as the contract's schema renders it to JSON. */
interface AgentOfJson {
  token_id: string;
  owner_account: string;
  agent_uri: OptionJson<string>;
  agent_wallet: OptionJson<string>;
  metadata_hash: OptionJson<Array<number | string>>;
  registered_at: string;
  status: { Active: [] } | { Revoked: [] };
  revoked_at: OptionJson<string>;
  revocation_reason: OptionJson<string>;
  external_reference: OptionJson<unknown>;
  on_chain_metadata: Array<{ key: string; value: number[] }>;
}

export class RegistryReader {
  private schemaCache: ArrayBuffer | undefined;

  constructor(
    private readonly client: ConcordiumGRPCClient,
    readonly contract: ContractAddress.Type,
  ) {}

  static fromIndex(client: ConcordiumGRPCClient, index: bigint, subindex = 0n): RegistryReader {
    return new RegistryReader(client, ContractAddress.create(index, subindex));
  }

  /** The registry module's embedded schema (cached). */
  async schema(): Promise<ArrayBuffer> {
    if (this.schemaCache) return this.schemaCache;
    const instance = await this.client.getInstanceInfo(this.contract);
    const raw = await this.client.getEmbeddedSchema(instance.sourceModule);
    if (!raw) throw new Error('registry module has no embedded schema');
    this.schemaCache = raw.buffer;
    return this.schemaCache;
  }

  /** Token ids are u64, rendered by the schema as 16 lowercase hex chars, little-endian. */
  static tokenIdFromNumber(n: bigint | number): string {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(n), true);
    return toHex(bytes);
  }

  static tokenIdToNumber(tokenId: string): bigint {
    if (!/^[0-9a-f]{16}$/.test(tokenId)) throw new Error(`not a CIS-8004 token id: ${tokenId}`);
    const bytes = Uint8Array.from(tokenId.match(/../g)!, (h) => parseInt(h, 16));
    return new DataView(bytes.buffer).getBigUint64(0, true);
  }

  private async view(entrypoint: string, parameter: unknown): Promise<unknown> {
    const schema = await this.schema();
    const ep = EntrypointName.fromString(entrypoint);
    const result = await this.client.invokeContract({
      contract: this.contract,
      method: ReceiveName.create(CONTRACT_NAME, ep),
      parameter: serializeUpdateContractParameters(CONTRACT_NAME, ep, parameter, schema),
    });
    if (result.tag !== 'success') {
      throw new RegistryViewError(entrypoint, result.reason);
    }
    if (!result.returnValue) return undefined;
    const bytes = ReturnValue.toBuffer(result.returnValue);
    const exact = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return deserializeReceiveReturnValue(
      exact as ArrayBuffer,
      schema,
      CONTRACT_NAME,
      ep,
    ) as unknown;
  }

  /** The full agent record, or undefined if no agent has this token id. */
  async agentOf(tokenId: string): Promise<RegistryAgent | undefined> {
    let result: OptionJson<AgentOfJson> | AgentOfJson;
    try {
      result = (await this.view('agentOf', tokenId)) as OptionJson<AgentOfJson> | AgentOfJson;
    } catch (err) {
      if (err instanceof RegistryViewError && err.isRejection) return undefined;
      throw err;
    }
    const raw = 'token_id' in result ? result : unwrap(result);
    if (!raw) return undefined;
    const hash = unwrap(raw.metadata_hash);
    const wallet = unwrap(raw.agent_wallet);
    const uri = unwrap(raw.agent_uri);
    const revokedAt = unwrap(raw.revoked_at);
    const reason = unwrap(raw.revocation_reason);
    return {
      agentId: raw.token_id,
      ownerAccount: AccountAddress.fromBase58(raw.owner_account).address,
      ...(wallet ? { agentWallet: AccountAddress.fromBase58(wallet).address } : {}),
      ...(uri ? { agentUri: uri } : {}),
      ...(hash ? { metadataHash: toHex(Uint8Array.from(hash.map(Number))) } : {}),
      registeredAt: raw.registered_at,
      status: 'Active' in raw.status ? 'active' : 'revoked',
      ...(revokedAt ? { revokedAt } : {}),
      ...(reason ? { revocationReason: reason } : {}),
    };
  }

  async agentWalletNonce(tokenId: string): Promise<bigint | undefined> {
    const raw = unwrap(
      await (this.view('getAgentWalletNonce', tokenId) as Promise<OptionJson<number | bigint>>),
    );
    return raw === undefined ? undefined : BigInt(raw);
  }
}
