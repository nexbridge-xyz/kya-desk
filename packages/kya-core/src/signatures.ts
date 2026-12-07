/**
 * Concordium account message signatures: the scheme wallets use for "sign message". The signer
 * signs sha256(account address ‖ 8 zero bytes ‖ message) with its account keys; the prefix keeps
 * a message signature from ever being a valid transaction signature. The SDK's signMessage
 * makes one and verifyMessageSignature checks it against the account's on-chain credential keys
 * and thresholds.
 *
 * KYA Desk uses it for the agent wallet's answer to a Desk challenge, the owner's mandate and
 * revoke request, and the new wallet's proof in CIS-8004 setAgentWallet. The Desk only ever
 * verifies; signing happens in the agent's or owner's own process.
 */
import { AccountAddress, signMessage, verifyMessageSignature } from '@concordium/web-sdk';
import type { AccountSigner, ConcordiumGRPCClient } from '@concordium/web-sdk';
import type { AccountSignatureMap } from './types.js';

export async function signAccountMessage(
  account: AccountAddress.Type,
  message: string | Uint8Array,
  signer: AccountSigner,
): Promise<AccountSignatureMap> {
  return signMessage(account, message, signer);
}

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

const SIG_HEX = /^[0-9a-f]{128}$/;

/** Validates the JSON shape of a signature map without trusting it: {cred: {key: hex64bytes}}. */
export function parseSignatureMap(value: unknown): AccountSignatureMap | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: AccountSignatureMap = {};
  const creds = Object.entries(value as Record<string, unknown>);
  if (creds.length === 0 || creds.length > 255) return undefined;
  for (const [cred, keys] of creds) {
    if (!/^\d{1,3}$/.test(cred) || Number(cred) > 255) return undefined;
    if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) return undefined;
    const entries = Object.entries(keys as Record<string, unknown>);
    if (entries.length === 0 || entries.length > 255) return undefined;
    const inner: Record<number, string> = {};
    for (const [key, sig] of entries) {
      if (!/^\d{1,3}$/.test(key) || Number(key) > 255) return undefined;
      if (typeof sig !== 'string' || !SIG_HEX.test(sig)) return undefined;
      inner[Number(key)] = sig;
    }
    out[Number(cred)] = inner;
  }
  return out;
}

/** The node's answer for an address with no account: gRPC status NOT_FOUND. */
function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'NOT_FOUND' || code === 5;
}

/**
 * Checks a message signature against the account's keys as they are on chain now.
 * Never throws for bad input: malformed signatures, unknown accounts and unknown key indexes are
 * all a plain `{ ok: false, reason }`. So is a node read that fails: the reason then says the
 * node could not be read, and "not found on chain" stays for an account the node says it has not.
 */
export async function verifyAccountMessage(
  client: ConcordiumGRPCClient,
  address: string,
  message: string | Uint8Array,
  signature: unknown,
): Promise<SignatureCheck> {
  const map = parseSignatureMap(signature);
  if (!map) return { ok: false, reason: 'signature is not a well-formed account signature map' };
  let account: AccountAddress.Type;
  try {
    account = AccountAddress.fromBase58(address);
  } catch {
    return { ok: false, reason: `not an account address: ${address}` };
  }
  let info;
  try {
    info = await client.getAccountInfo(account);
  } catch (err) {
    if (isNotFound(err)) return { ok: false, reason: 'the account was not found on chain' };
    return {
      ok: false,
      reason: `the node read of the account failed, so the signature was not checked (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  try {
    const ok = await verifyMessageSignature(message, map, info);
    return ok
      ? { ok: true }
      : { ok: false, reason: "it does not verify against the account's on-chain keys" };
  } catch (err) {
    return {
      ok: false,
      reason: `it does not match the account's credentials (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

/**
 * Serializes a signature map the way smart contracts read `AccountSignatures`
 * (concordium-std): u8 credential count, then per credential its u8 index, u8 key count and per
 * key its u8 index, the Ed25519 tag 0 and the 64 signature bytes. Maps are ordered by index.
 */
export function serializeAccountSignaturesForContract(signature: AccountSignatureMap): Uint8Array {
  const out: number[] = [];
  const creds = Object.keys(signature)
    .map(Number)
    .sort((a, b) => a - b);
  out.push(creds.length);
  for (const cred of creds) {
    const keys = signature[cred] ?? {};
    const keyIndexes = Object.keys(keys)
      .map(Number)
      .sort((a, b) => a - b);
    out.push(cred, keyIndexes.length);
    for (const k of keyIndexes) {
      const hex = keys[k] ?? '';
      if (!SIG_HEX.test(hex)) throw new Error(`signature ${cred}/${k} is not 64 bytes of hex`);
      out.push(k, 0, ...Buffer.from(hex, 'hex'));
    }
  }
  return Uint8Array.from(out);
}
