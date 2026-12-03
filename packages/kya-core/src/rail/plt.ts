/**
 * PltRail: KYAJPY as a Concordium Protocol-Level Token, through the SDK's `plt` module.
 *
 * Reads are open to anyone. Writes are signed by the rail's account, which must be the token's
 * governance account (the issuer key, used only for governance and treasury transfers). Every
 * write waits for finalization and returns the outcome as the chain recorded it: a forbidden
 * transfer is submitted anyway (`validate: false`), so the chain's rejection is on record.
 */
import { AccountAddress, Cbor, CborMemo, Token, TokenAmount, TokenId } from '@concordium/web-sdk';
import type {
  AccountInfo,
  AccountSigner,
  ConcordiumGRPCClient,
  TransactionHash,
} from '@concordium/web-sdk';
import type { ExplorerLinks } from '../chain/explorer.js';
import { waitForOutcome } from '../chain/submit.js';
import type { Address, TokenInfo, TokenRail, TransferRequest, TxRef } from '../types.js';
import { MEMO_MAX_BYTES } from './fake.js';

export interface PltRailOptions {
  client: ConcordiumGRPCClient;
  links: ExplorerLinks;
  tokenId: string;
  /** The governance account. Only needed for writes. */
  account?: { address: AccountAddress.Type; signer: AccountSigner };
}

export class PltRail implements TokenRail {
  readonly kind = 'plt' as const;
  private readonly id: TokenId.Type;

  constructor(private readonly o: PltRailOptions) {
    this.id = TokenId.fromString(o.tokenId);
  }

  /** The token with its current state. Fetched on every call, so list and pause state are fresh. */
  private token(): Promise<Token.Type> {
    return Token.fromId(this.o.client, this.id);
  }

  async info(): Promise<TokenInfo> {
    const token = await this.token();
    const state = token.moduleState;
    return {
      tokenId: this.o.tokenId,
      decimals: token.info.state.decimals,
      totalSupply: token.info.state.totalSupply.value,
      governanceAccount: state.governanceAccount
        ? AccountAddress.toBase58(state.governanceAccount.address)
        : '',
      allowList: state.allowList === true,
      denyList: state.denyList === true,
      mintable: state.mintable === true,
      burnable: state.burnable === true,
      paused: state.paused === true,
      ...(state.metadata ? { metadataUrl: state.metadata.url } : {}),
    };
  }

  private async accountState(
    account: Address,
  ): Promise<{ balance: bigint; allowList: boolean; denyList: boolean }> {
    const info: AccountInfo = await this.o.client.getAccountInfo(
      AccountAddress.fromBase58(account),
    );
    const entry = info.accountTokens.find((t) => t.id.value === this.id.value)?.state;
    const module =
      entry?.moduleState === undefined
        ? undefined
        : Cbor.decode(entry.moduleState, 'TokenModuleAccountState');
    return {
      balance: entry?.balance.value ?? 0n,
      allowList: module?.allowList === true,
      denyList: module?.denyList === true,
    };
  }

  async balanceOf(account: Address): Promise<bigint> {
    return (await this.accountState(account)).balance;
  }

  async isAllowed(account: Address): Promise<boolean> {
    return (await this.accountState(account)).allowList;
  }

  async isDenied(account: Address): Promise<boolean> {
    return (await this.accountState(account)).denyList;
  }

  private signerAccount(): { address: AccountAddress.Type; signer: AccountSigner } {
    if (!this.o.account) throw new Error('this PltRail is read-only: no governance account loaded');
    return this.o.account;
  }

  private async settle(sent: Promise<TransactionHash.Type>): Promise<TxRef> {
    const hash = await sent;
    return (await waitForOutcome(this.o.client, hash, this.o.links)).ref;
  }

  private async list(op: typeof Token.addAllowList, account: Address): Promise<TxRef> {
    const { address, signer } = this.signerAccount();
    const token = await this.token();
    return this.settle(op(token, address, AccountAddress.fromBase58(account), signer));
  }

  allow(account: Address): Promise<TxRef> {
    return this.list(Token.addAllowList, account);
  }

  disallow(account: Address): Promise<TxRef> {
    return this.list(Token.removeAllowList, account);
  }

  deny(account: Address): Promise<TxRef> {
    return this.list(Token.addDenyList, account);
  }

  undeny(account: Address): Promise<TxRef> {
    return this.list(Token.removeDenyList, account);
  }

  async mint(amount: bigint): Promise<TxRef> {
    const { address, signer } = this.signerAccount();
    const token = await this.token();
    const value = TokenAmount.create(amount, token.info.state.decimals);
    return this.settle(
      Token.mint(token, address, value, signer, undefined, { autoScale: false, validate: false }),
    );
  }

  async burn(amount: bigint): Promise<TxRef> {
    const { address, signer } = this.signerAccount();
    const token = await this.token();
    const value = TokenAmount.create(amount, token.info.state.decimals);
    return this.settle(
      Token.burn(token, address, value, signer, undefined, { autoScale: false, validate: false }),
    );
  }

  /** A treasury transfer from the governance account. Submitted even if the chain will reject it. */
  async transfer(request: TransferRequest): Promise<TxRef> {
    const { address, signer } = this.signerAccount();
    return transferPlt(
      this.o.client,
      this.o.links,
      await this.token(),
      { address, signer },
      request,
    );
  }
}

/**
 * A PLT transfer signed by any account. The drill uses this with the agent's leaked key, straight
 * through the SDK, to show the chain's own rejection after a freeze.
 */
export async function transferPlt(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  token: Token.Type,
  sender: { address: AccountAddress.Type; signer: AccountSigner },
  { to, amount, memo }: TransferRequest,
): Promise<TxRef> {
  if (memo !== undefined && Buffer.byteLength(memo, 'utf8') > MEMO_MAX_BYTES) {
    throw new Error(`memo is longer than ${MEMO_MAX_BYTES} bytes`);
  }
  const hash = await Token.transfer(
    token,
    sender.address,
    {
      recipient: AccountAddress.fromBase58(to),
      amount: TokenAmount.create(amount, token.info.state.decimals),
      ...(memo !== undefined ? { memo: CborMemo.fromString(memo) } : {}),
    },
    sender.signer,
    undefined,
    { autoScale: false, validate: false },
  );
  return (await waitForOutcome(client, hash, links)).ref;
}
