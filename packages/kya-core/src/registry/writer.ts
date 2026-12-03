/**
 * Writes to the Agent Registry (CIS-8004): register, setAgentWallet, setAgentURI, revoke and the
 * CIS-2 transfer of the agent token. Every call is dry-run with `invokeContract` first, so a call
 * the contract would reject fails here with the contract's own error name and costs nothing.
 *
 * Parameters are serialized with the schema embedded in the contract module. The
 * setAgentWallet proof is the new wallet's plain ed25519 signature over the CIS-8004
 * "setAgentWallet signed message" (162 bytes), without the wallet "sign message" prefix: that is
 * what the contract's check_account_signature verifies. Source: the description of Concordium's
 * registry MCP tool `set_agent_wallet_canonical_bytes`; checked live on testnet (a prefixed
 * signature is rejected with InvalidAgentWalletProof, -7212). Our 162 bytes equal that tool's.
 */
import {
  AccountAddress,
  CcdAmount,
  ContractAddress,
  ContractEvent,
  Energy,
  EntrypointName,
  ReceiveName,
  ReturnValue,
  Transaction,
  TransactionEventTag,
  TransactionExpiry,
  TransactionKindString,
  TransactionSummaryType,
  deserializeReceiveError,
  serializeUpdateContractParameters,
} from '@concordium/web-sdk';
import type { AccountSigner, ConcordiumGRPCClient, Parameter } from '@concordium/web-sdk';
import { signSendWait } from '../chain/submit.js';
import type { SubmitResult } from '../chain/submit.js';
import type { ExplorerLinks } from '../chain/explorer.js';
import type { AccountKey } from '../keyfile.js';
import { serializeAccountSignaturesForContract } from '../signatures.js';
import type { AccountSignatureMap, TxRef } from '../types.js';
import { CIS8004_CONTRACT_NAME, nameCis8004Error } from './reader.js';
import type { RegistryReader } from './reader.js';

const SET_AGENT_WALLET_TAG = 'CIS-8004/v1/setAgentWallet';
/** Event tag of `Registered` (CIS-8004 "Logged events"). */
const REGISTERED_EVENT_TAG = 240;

/**
 * The new wallet's proof for setAgentWallet: plain ed25519 over the 162-byte message, one
 * signature per key, as an account signature map. Runs where the wallet key lives.
 */
export async function signAgentWalletProof(
  message: Uint8Array,
  walletSigner: AccountSigner,
): Promise<AccountSignatureMap> {
  if (message.length !== 162) throw new Error('setAgentWallet message must be 162 bytes');
  const bytes = message.buffer.slice(
    message.byteOffset,
    message.byteOffset + message.byteLength,
  ) as ArrayBuffer;
  return walletSigner.sign(bytes);
}

export class RegistryWriteError extends Error {
  constructor(
    readonly entrypoint: string,
    readonly contractError: string,
  ) {
    super(`${entrypoint} would be rejected by the registry: ${contractError}`);
  }
}

const u64le = (n: bigint): Buffer => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};

/** Optional values in the schema's JSON form. */
const some = <T>(v: T | undefined): { Some: [T] } | { None: [] } =>
  v === undefined ? { None: [] } : { Some: [v] };

export class RegistryWriter {
  private genesisHex: string | undefined;

  constructor(
    readonly reader: RegistryReader,
    private readonly client: ConcordiumGRPCClient,
    private readonly links: ExplorerLinks,
  ) {}

  private receiveName(entrypoint: string): ReceiveName.Type {
    return ReceiveName.create(CIS8004_CONTRACT_NAME, EntrypointName.fromString(entrypoint));
  }

  private async parameter(entrypoint: string, value: unknown): Promise<Parameter.Type> {
    return serializeUpdateContractParameters(
      CIS8004_CONTRACT_NAME,
      EntrypointName.fromString(entrypoint),
      value,
      await this.reader.schema(),
    );
  }

  /** Runs the update without sending it. Returns the energy used, or the contract's error. */
  async dryRun(
    sender: AccountAddress.Type,
    entrypoint: string,
    value: unknown,
  ): Promise<{ ok: true; usedEnergy: bigint } | { ok: false; error: string; code?: number }> {
    const parameter = await this.parameter(entrypoint, value);
    const result = await this.client.invokeContract({
      contract: this.reader.contract,
      invoker: sender,
      method: this.receiveName(entrypoint),
      parameter,
    });
    if (result.tag === 'success') return { ok: true, usedEnergy: result.usedEnergy.value };
    const reason = result.reason as { tag?: string; rejectReason?: number } | null;
    const code = reason?.tag === 'RejectedReceive' ? reason.rejectReason : undefined;
    let error = code !== undefined ? (nameCis8004Error(code) ?? `code ${code}`) : 'failed';
    if (result.returnValue) {
      try {
        const bytes = ReturnValue.toBuffer(result.returnValue);
        const decoded = deserializeReceiveError(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          await this.reader.schema(),
          CIS8004_CONTRACT_NAME,
          EntrypointName.fromString(entrypoint),
        ) as Record<string, unknown>;
        error = Object.keys(decoded)[0] ?? error;
      } catch {
        // keep the name derived from the code
      }
    }
    return { ok: false, error, ...(code !== undefined ? { code } : {}) };
  }

  private async send(owner: AccountKey, entrypoint: string, value: unknown): Promise<SubmitResult> {
    const dry = await this.dryRun(owner.address, entrypoint, value);
    if (!dry.ok) throw new RegistryWriteError(entrypoint, dry.error);
    const energy = Energy.create((dry.usedEnergy * 12n) / 10n + 500n);
    const { nonce } = await this.client.getNextAccountNonce(owner.address);
    const tx = Transaction.updateContract(
      {
        amount: CcdAmount.zero(),
        address: this.reader.contract,
        receiveName: this.receiveName(entrypoint),
        message: await this.parameter(entrypoint, value),
      },
      energy,
    )
      .addMetadata({ sender: owner.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
      .build();
    return signSendWait(this.client, tx, owner.signer, this.links, {
      nameContractError: nameCis8004Error,
    });
  }

  /** Mints a new agent token to `owner`. The registry sets the agent wallet to the owner. */
  async register(
    owner: AccountKey,
    opts: { agentUri?: string; metadataHash?: string } = {},
  ): Promise<{ tokenId: string; tx: TxRef }> {
    const { ref, summary } = await this.send(owner, 'register', {
      agent_uri: some(opts.agentUri),
      external_reference: { None: [] },
      initial_metadata: [],
      metadata_hash: some(
        opts.metadataHash ? [...Buffer.from(opts.metadataHash, 'hex')] : undefined,
      ),
    });
    if (ref.outcome !== 'success') throw new Error(`register rejected: ${ref.rejectReason}`);
    const tokenId = this.registeredTokenId(summary);
    if (!tokenId) throw new Error(`register ${ref.hash}: no Registered event found`);
    return { tokenId, tx: ref };
  }

  private registeredTokenId(summary: SubmitResult['summary']): string | undefined {
    if (
      summary.type !== TransactionSummaryType.AccountTransaction ||
      summary.transactionType !== TransactionKindString.Update
    ) {
      return undefined;
    }
    for (const event of summary.events) {
      if (!event || event.tag !== TransactionEventTag.Updated) continue;
      if (!ContractAddress.equals(event.address, this.reader.contract)) continue;
      for (const raw of event.events) {
        const bytes = ContractEvent.toBuffer(raw);
        if (bytes[0] === REGISTERED_EVENT_TAG && bytes[1] === 8) {
          return Buffer.from(bytes.subarray(2, 10)).toString('hex');
        }
      }
    }
    return undefined;
  }

  /** Pins the card URL and the SHA-256 of its served bytes. */
  async setAgentUri(
    owner: AccountKey,
    tokenId: string,
    agentUri: string,
    metadataHash: string,
  ): Promise<TxRef> {
    if (!/^[0-9a-f]{64}$/.test(metadataHash)) throw new Error('metadataHash must be 32 bytes hex');
    const { ref } = await this.send(owner, 'setAgentURI', {
      token_id: tokenId,
      agent_uri: some(agentUri),
      metadata_hash: some([...Buffer.from(metadataHash, 'hex')]),
    });
    return ref;
  }

  private async genesisHash(): Promise<string> {
    this.genesisHex ??= (await this.client.getConsensusStatus()).genesisBlock.toString();
    return this.genesisHex;
  }

  /**
   * The 162-byte message the new wallet signs (CIS-8004 "setAgentWallet signed message"):
   * tag ‖ token id (u64 LE) ‖ owner ‖ new wallet ‖ wallet-set nonce (u64 LE) ‖ deadline
   * (ms, u64 LE) ‖ contract (index, subindex u64 LE) ‖ genesis hash.
   */
  async setAgentWalletMessage(
    tokenId: string,
    owner: string,
    newWallet: string,
    deadline: Date,
  ): Promise<Uint8Array> {
    const nonce = (await this.reader.agentWalletNonce(tokenId)) ?? 0n;
    const message = Buffer.concat([
      Buffer.from(SET_AGENT_WALLET_TAG, 'ascii'),
      Buffer.from(tokenId, 'hex'),
      Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(owner))),
      Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(newWallet))),
      u64le(nonce),
      u64le(BigInt(deadline.getTime())),
      u64le(this.reader.contract.index),
      u64le(this.reader.contract.subindex),
      Buffer.from(await this.genesisHash(), 'hex'),
    ]);
    if (message.length !== 162)
      throw new Error(`setAgentWallet message is ${message.length} bytes`);
    return message;
  }

  /** Points the agent at `newWallet`; `signature` is the new wallet's over setAgentWalletMessage. */
  async setAgentWallet(
    owner: AccountKey,
    tokenId: string,
    newWallet: string,
    deadline: Date,
    signature: AccountSignatureMap,
  ): Promise<TxRef> {
    if (deadline.getMilliseconds() !== 0) throw new Error('deadline must be whole seconds');
    const { ref } = await this.send(owner, 'setAgentWallet', {
      token_id: tokenId,
      new_wallet: newWallet,
      deadline: deadline.toISOString().replace('.000Z', 'Z'),
      signature: [...serializeAccountSignaturesForContract(signature)],
    });
    return ref;
  }

  /** Owner revokes the agent. Irreversible; later updates fail with AgentRevoked. */
  async revoke(owner: AccountKey, tokenId: string, reason?: string): Promise<TxRef> {
    const { ref } = await this.send(owner, 'revoke', { token_id: tokenId, reason: some(reason) });
    return ref;
  }

  /** CIS-2 transfer of the agent token. The registry clears the agent wallet on transfer. */
  async transfer(owner: AccountKey, tokenId: string, to: string): Promise<TxRef> {
    const { ref } = await this.send(owner, 'transfer', [
      {
        token_id: tokenId,
        amount: '1',
        from: { Account: [owner.address.address] },
        to: { Account: [to] },
        data: '',
      },
    ]);
    return ref;
  }
}
