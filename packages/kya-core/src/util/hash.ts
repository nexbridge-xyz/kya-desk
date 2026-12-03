import { createHash, randomBytes } from 'node:crypto';
import { canonicalBytes } from './jcs.js';

/** Lowercase hex SHA-256. Strings are hashed as UTF-8. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** SHA-256 over the RFC 8785 canonical form of a JSON value. */
export function jcsSha256(value: unknown): string {
  return sha256Hex(canonicalBytes(value));
}

/** 64 zeros: the "previous hash" of the first evidence line. */
export const ZERO_HASH = '0'.repeat(64);

/** A random hex nonce (default 32 bytes). */
export function randomNonce(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

export const isSha256Hex = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
