/**
 * The KYAJPY contract token's allow and deny lists, read with its `listStatus` view
 * (contracts/kyajpy-cis2). Browser-safe: no Buffer. The same bytes as packages/cis2-rail's codec
 * (encodeListStatus, decodeListStatus); test/contract-lists.test.ts checks that.
 */

/** listStatus for one account: u16 count, then tag 0 and the 32 address bytes. */
export function encodeListStatusOne(accountBytes: Uint8Array): Uint8Array {
  if (accountBytes.length !== 32) throw new Error('an account address has 32 bytes');
  const out = new Uint8Array(2 + 1 + 32);
  out.set([1, 0, 0]);
  out.set(accountBytes, 3);
  return out;
}

export interface ListStatus {
  allowed: boolean;
  denied: boolean;
}

/** The answer for one account: u16 count (1), then two bools. Anything else is an error. */
export function decodeListStatusOne(bytes: Uint8Array): ListStatus {
  const bool = (v: number | undefined) => {
    if (v !== 0 && v !== 1) throw new Error(`listStatus: not a bool: ${v}`);
    return v === 1;
  };
  if (bytes.length !== 4 || bytes[0] !== 1 || bytes[1] !== 0) {
    throw new Error(`listStatus: unexpected answer (${bytes.length} bytes)`);
  }
  return { allowed: bool(bytes[2]), denied: bool(bytes[3]) };
}

/** The contract's name in its receive names, as in packages/cis2-rail (CIS2_CONTRACT_NAME). */
export const CIS2_CONTRACT_NAME = 'kyajpy_cis2';
