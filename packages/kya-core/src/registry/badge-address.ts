/**
 * The badge string of a registry agent. Kept apart from card.ts, which needs node:crypto, so the
 * browser entry can use it.
 */
import { tokenAddressToBase58 } from '@concordium/web-sdk';
import type { ContractAddress } from '@concordium/web-sdk';

/** The badge string: the Base58Check CIS-2 token address of the agent's CIS-8004 token. */
export function badgeOf(contract: ContractAddress.Type, tokenId: string): string {
  return tokenAddressToBase58({ contract, id: tokenId });
}
