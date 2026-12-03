/**
 * The 402 nonce and the memo that carries it.
 *
 * The seller issues one nonce per 402 answer. The buyer's transfer must carry it as its memo, so
 * the finalized transaction on chain names the sale it pays for. The memo bytes are the CBOR
 * encoding of the nonce as a text string, on both rails: a CCD `transferWithMemo` memo, and a PLT
 * transfer's `CborMemo.fromString(nonce)` (the two produce the same bytes).
 */
import { randomBytes } from 'node:crypto';
import { cborDecode, cborEncode } from '@concordium/web-sdk';

export const NONCE_PREFIX = 'kya-x402:';
/** 16 random bytes in base64url: 22 characters. */
const NONCE_PATTERN = /^kya-x402:[A-Za-z0-9_-]{22}$/;

/** Kept well under the 255-byte memo limit we observe (docs/VERIFIED.md, section 4). */
export const MEMO_ENCODING = 'cbor-text';

export function newNonce(): string {
  return NONCE_PREFIX + randomBytes(16).toString('base64url');
}

export const isNonce = (value: unknown): value is string =>
  typeof value === 'string' && NONCE_PATTERN.test(value);

export function memoBytes(nonce: string): Uint8Array {
  return cborEncode(nonce);
}

/** Decodes memo bytes as a CBOR text string. Undefined for anything else. */
export function decodeMemo(bytes: Uint8Array): string | undefined {
  try {
    const value: unknown = cborDecode(bytes);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function decodeMemoHex(hex: string): string | undefined {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) return undefined;
  return decodeMemo(Uint8Array.from(Buffer.from(hex, 'hex')));
}
