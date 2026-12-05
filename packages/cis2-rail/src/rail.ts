/**
 * Cis2Rail: KYAJPY on the CIS-2 fallback contract (contracts/kyajpy-cis2), behind the same
 * TokenRail interface as PltRail and FakeRail. Testnet fallback only, if the KYAJPY PLT is not
 * issued in time.
 *
 * As with PltRail, reads are open to anyone, and writes are signed by the rail's account, which
 * must be the contract's issuer: the account that sent `init`. Only the issuer can mint, burn,
 * change the lists and pause. Every write waits for finalization and returns the outcome as the
 * chain recorded it. A transfer the contract will reject is sent anyway, so the rejection is on
 * record, as PltRail does with `validate: false`. Each TxRef comes from the chain, so the fee is
 * whatever the chain charged for that transaction.
 *
 * This file never loads a key. The caller passes the issuer's account for writes.
 */
import {
  AccountAddress,
  CcdAmount,
  ContractName,
  Energy,
  EntrypointName,
  Parameter,
  ReceiveName,
  ReturnValue,
  TransactionExpiry,
  cborEncode,
} from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import type { AccountSigner, ConcordiumGRPCClient, ContractAddress } from '@concordium/web-sdk';
import { signSendWait } from '@kya-desk/kya-core';
import type {
  Address,
  ExplorerLinks,
  TokenInfo,
  TokenRail,
  TransferRequest,
  TxRef,
} from '@kya-desk/kya-core';
import {
  MEMO_MAX_BYTES,
  decodeBalanceOf,
  decodeInfoView,
  decodeListStatus,
  encodeAmount,
  encodeBalanceOf,
  encodeBool,
  encodeListStatus,
  encodeTransfer,
  encodeUpdateList,
} from './codec.js';
import type { ListAction, ListName } from './codec.js';

export const CIS2_CONTRACT_NAME = 'kyajpy_cis2';

/**
 * The contract's reject codes, named as FakeRail and the PLT name the same refusals, so evidence
 * reads the same on every rail.
 */
const CONTRACT_ERRORS: Record<number, string> = {
  [-42000001]: 'unknown token id',
  [-42000002]: 'tokenBalanceInsufficient',
  [-42000003]: 'unauthorized: not the issuer, owner or operator',
  [-1]: 'parameter does not parse',
  [-2]: 'event log full',
  [-3]: 'event log malformed',
  [-4]: 'the receiving contract refused the transfer',
  [-5]: 'operationNotPermitted {"reason":"token is paused"}',
  [-6]: 'operationNotPermitted {"reason":"sender in deny list"}',
  [-7]: 'operationNotPermitted {"reason":"recipient in deny list"}',
  [-8]: 'operationNotPermitted {"reason":"sender not in allow list"}',
  [-9]: 'operationNotPermitted {"reason":"recipient not in allow list"}',
  [-10]: `memo is longer than ${MEMO_MAX_BYTES} bytes`,
  [-11]: 'amount overflow',
};

export const nameCis2Error = (code: number): string | undefined => CONTRACT_ERRORS[code];

/** Energy for an update the dry run says will fail: enough for the contract to reject on chain. */
const ENERGY_FOR_REJECTED_UPDATE = 10_000n;

export interface Cis2Account {
  address: AccountAddress.Type;
  signer: AccountSigner;
}

export interface Cis2RailOptions {
  client: ConcordiumGRPCClient;
  links: ExplorerLinks;
  contract: ContractAddress.Type;
  /** The label for TokenInfo.tokenId. The contract has one token with the empty id. */
  tokenId?: string;
  /** The issuer's account. Only needed for writes. */
  account?: Cis2Account;
}

export class Cis2ViewError extends Error {
  constructor(entrypoint: string, reason: unknown) {
    super(
      `${CIS2_CONTRACT_NAME}.${entrypoint} failed: ${JSON.stringify(reason, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))}`,
    );
    this.name = 'Cis2ViewError';
  }
}

const receiveName = (entrypoint: string): ReceiveName.Type =>
  ReceiveName.create(
    ContractName.fromString(CIS2_CONTRACT_NAME),
    EntrypointName.fromString(entrypoint),
  );

const toArrayBuffer = (b: Uint8Array): ArrayBuffer =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Reads a view. Open to anyone. */
async function view(
  client: ConcordiumGRPCClient,
  contract: ContractAddress.Type,
  entrypoint: string,
  parameter: Uint8Array,
): Promise<Uint8Array> {
  const result = await client.invokeContract({
    contract,
    method: receiveName(entrypoint),
    parameter: Parameter.fromBuffer(toArrayBuffer(parameter)),
  });
  if (result.tag !== 'success') throw new Cis2ViewError(entrypoint, result.reason);
  return result.returnValue
    ? Uint8Array.from(ReturnValue.toBuffer(result.returnValue))
    : new Uint8Array();
}

/**
 * Sends an update signed by `sender` and waits for it. The dry run sizes the energy; if it says
 * the contract will reject, the update is sent anyway with fixed energy, so the rejection is on
 * chain with its reason.
 */
async function update(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  contract: ContractAddress.Type,
  sender: Cis2Account,
  entrypoint: string,
  parameter: Uint8Array,
): Promise<TxRef> {
  const message = Parameter.fromBuffer(toArrayBuffer(parameter));
  const method = receiveName(entrypoint);
  const dry = await client.invokeContract({
    contract,
    invoker: sender.address,
    method,
    parameter: message,
  });
  const energy =
    dry.tag === 'success' ? (dry.usedEnergy.value * 12n) / 10n + 500n : ENERGY_FOR_REJECTED_UPDATE;
  const { nonce } = await client.getNextAccountNonce(sender.address);
  const tx = Transaction.updateContract(
    { amount: CcdAmount.zero(), address: contract, receiveName: method, message },
    Energy.create(energy),
  )
    .addMetadata({ sender: sender.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
    .build();
  const { ref } = await signSendWait(client, tx, sender.signer, links, {
    nameContractError: nameCis2Error,
  });
  return ref;
}

/** The memo as the PLT rail writes it: the CBOR text of the string. */
function memoData(memo: string | undefined): Uint8Array {
  if (memo === undefined) return new Uint8Array();
  const data = Uint8Array.from(cborEncode(memo));
  if (data.length > MEMO_MAX_BYTES) throw new Error(`memo is longer than ${MEMO_MAX_BYTES} bytes`);
  return data;
}

export class Cis2Rail implements TokenRail {
  readonly kind = 'cis2' as const;

  constructor(private readonly o: Cis2RailOptions) {}

  private view(entrypoint: string, parameter: Uint8Array): Promise<Uint8Array> {
    return view(this.o.client, this.o.contract, entrypoint, parameter);
  }

  private issuer(): Cis2Account {
    if (!this.o.account) throw new Error('this Cis2Rail is read-only: no issuer account loaded');
    return this.o.account;
  }

  private async update(entrypoint: string, parameter: Uint8Array): Promise<TxRef> {
    return update(
      this.o.client,
      this.o.links,
      this.o.contract,
      this.issuer(),
      entrypoint,
      parameter,
    );
  }

  async info(): Promise<TokenInfo> {
    const v = decodeInfoView(await this.view('viewInfo', new Uint8Array()));
    return {
      tokenId: this.o.tokenId ?? 'KYAJPY',
      decimals: v.decimals,
      totalSupply: v.totalSupply,
      governanceAccount: v.issuer,
      allowList: true,
      denyList: true,
      mintable: true,
      burnable: true,
      paused: v.paused,
      metadataUrl: v.metadataUrl,
    };
  }

  async balanceOf(account: Address): Promise<bigint> {
    const [balance] = decodeBalanceOf(await this.view('balanceOf', encodeBalanceOf([account])));
    if (balance === undefined) throw new Error('balanceOf returned no balance');
    return balance;
  }

  private async status(account: Address) {
    const [status] = decodeListStatus(await this.view('listStatus', encodeListStatus([account])));
    if (!status) throw new Error('listStatus returned nothing');
    return status;
  }

  async isAllowed(account: Address): Promise<boolean> {
    return (await this.status(account)).allowed;
  }

  async isDenied(account: Address): Promise<boolean> {
    return (await this.status(account)).denied;
  }

  private list(list: ListName, action: ListAction, account: Address): Promise<TxRef> {
    return this.update('updateList', encodeUpdateList(list, action, account));
  }

  allow(account: Address): Promise<TxRef> {
    return this.list('allow', 'add', account);
  }

  disallow(account: Address): Promise<TxRef> {
    return this.list('allow', 'remove', account);
  }

  deny(account: Address): Promise<TxRef> {
    return this.list('deny', 'add', account);
  }

  undeny(account: Address): Promise<TxRef> {
    return this.list('deny', 'remove', account);
  }

  mint(amount: bigint): Promise<TxRef> {
    return this.update('mint', encodeAmount(amount));
  }

  burn(amount: bigint): Promise<TxRef> {
    return this.update('burn', encodeAmount(amount));
  }

  /** Pause or unpause. Not in TokenRail; FakeRail has the same method. */
  setPaused(paused: boolean): Promise<TxRef> {
    return this.update('setPaused', encodeBool(paused));
  }

  /** A treasury transfer from the issuer. Sent even if the contract will reject it. */
  async transfer(request: TransferRequest): Promise<TxRef> {
    const issuer = this.issuer();
    return transferCis2(this.o.client, this.o.links, this.o.contract, issuer, request);
  }
}

/**
 * A transfer signed by any account, straight to the contract. The drill uses this with the agent's
 * key to show the contract's own rejection after a freeze, bypassing all our apps.
 */
export function transferCis2(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  contract: ContractAddress.Type,
  sender: Cis2Account,
  { to, amount, memo }: TransferRequest,
): Promise<TxRef> {
  const parameter = encodeTransfer({
    from: AccountAddress.toBase58(sender.address),
    to,
    amount,
    data: memoData(memo),
  });
  return update(client, links, contract, sender, 'transfer', parameter);
}
