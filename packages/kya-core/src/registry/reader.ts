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

const CONTRACT_NAME = ContractName.fromString('CIS-8004');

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
  private schema: ArrayBuffer | undefined;

  constructor(
    private readonly client: ConcordiumGRPCClient,
    readonly contract: ContractAddress.Type,
  ) {}

  static fromIndex(client: ConcordiumGRPCClient, index: bigint, subindex = 0n): RegistryReader {
    return new RegistryReader(client, ContractAddress.create(index, subindex));
  }

  private async moduleSchema(): Promise<ArrayBuffer> {
    if (this.schema) return this.schema;
    const instance = await this.client.getInstanceInfo(this.contract);
    const raw = await this.client.getEmbeddedSchema(instance.sourceModule);
    if (!raw) throw new Error('registry module has no embedded schema');
    this.schema = raw.buffer;
    return this.schema;
  }

  /** Token ids are u64, rendered by the schema as 16 lowercase hex chars, little-endian. */
  static tokenIdFromNumber(n: bigint | number): string {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64LE(BigInt(n));
    return buf.toString('hex');
  }

  static tokenIdToNumber(tokenId: string): bigint {
    if (!/^[0-9a-f]{16}$/.test(tokenId)) throw new Error(`not a CIS-8004 token id: ${tokenId}`);
    return Buffer.from(tokenId, 'hex').readBigUInt64LE();
  }

  private async view(entrypoint: string, parameter: unknown): Promise<unknown> {
    const schema = await this.moduleSchema();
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
      ...(hash ? { metadataHash: Buffer.from(hash.map(Number)).toString('hex') } : {}),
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
