/**
 * The token a rail.switch entry (or GET /kya/status) names, as something the scripts can read and
 * pay with: a PLT by token id, or the KYAJPY CIS-2 fallback contract by address. Reads only need
 * the node; a payment is signed by the given account, straight through the SDK.
 */
import { ContractAddress, Token, TokenId } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { Cis2Rail, transferCis2 } from '@kya-desk/cis2-rail';
import { PltRail, transferPlt } from '@kya-desk/kya-core';
import type {
  AccountKey,
  ExplorerLinks,
  RailToken,
  TokenRail,
  TransferRequest,
  TxRef,
} from '@kya-desk/kya-core';

export type ChainToken = Exclude<RailToken, { rail: 'fake' }>;

export const isChainToken = (t: RailToken | undefined): t is ChainToken =>
  t?.rail === 'plt' || t?.rail === 'cis2';

/** "PLT KYAJPY" or "CIS-2 <12345,0>", for messages. */
export function tokenLabel(t: ChainToken): string {
  return t.rail === 'plt'
    ? `PLT ${t.tokenId}`
    : `CIS-2 <${t.contract.index},${t.contract.subindex}>`;
}

export function contractOf(t: Extract<RailToken, { rail: 'cis2' }>): ContractAddress.Type {
  return ContractAddress.create(BigInt(t.contract.index), BigInt(t.contract.subindex));
}

/** A read-only rail for the token: info, balances and both lists. */
export function readRail(
  t: ChainToken,
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
): TokenRail {
  return t.rail === 'plt'
    ? new PltRail({ client, links, tokenId: t.tokenId })
    : new Cis2Rail({ client, links, contract: contractOf(t), tokenId: t.tokenId });
}

/**
 * Pays with the token from any account. Submitted even when the chain will reject it: the drill
 * needs the rejection on chain.
 */
export async function payer(
  t: ChainToken,
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
): Promise<(sender: AccountKey, request: TransferRequest) => Promise<TxRef>> {
  if (t.rail === 'cis2') {
    const contract = contractOf(t);
    return (sender, request) => transferCis2(client, links, contract, sender, request);
  }
  const token = await Token.fromId(client, TokenId.fromString(t.tokenId));
  return (sender, request) => transferPlt(client, links, token, sender, request);
}
