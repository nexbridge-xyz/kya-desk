/**
 * The evidence log: append-only JSONL. Each entry carries the previous entry's hash, and its own
 * hash is sha256 over the JCS form of {seq, at, kind, agentId?, payload, prevHash}. Changing,
 * removing or reordering any line breaks every hash after it, which `verifyEvidenceChain` reports.
 *
 * The head hash is anchored on chain with RegisterData by `desk-ops` (after each drill and once a
 * day): CBOR {type: "evidence-head", version: 1, seq, hash}, 60-odd bytes, no payload content.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cborDecode, cborEncode } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { registerData } from './chain/anchor.js';
import type { AnchorAccount } from './chain/anchor.js';
import type { ExplorerLinks } from './chain/explorer.js';
import type { AgentId, EvidenceEntry, EvidenceKind, Sha256Hex, TxRef } from './types.js';
import { ZERO_HASH, isSha256Hex, jcsSha256 } from './util/hash.js';

const KINDS: readonly EvidenceKind[] = [
  'decision',
  'load',
  'payment',
  'freeze',
  'unfreeze',
  'offboard',
  'anchor',
  'drill',
  'annotation',
  'rail.switch',
];

type Unhashed<P> = Omit<EvidenceEntry<P>, 'hash'>;

/** The hashed part of an entry. `agentId` is left out when absent, never set to undefined. */
function hashedPart<P>(entry: Unhashed<P>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    seq: entry.seq,
    at: entry.at,
    kind: entry.kind,
    payload: entry.payload,
    prevHash: entry.prevHash,
  };
  if (entry.agentId !== undefined) base.agentId = entry.agentId;
  return base;
}

export const evidenceEntryHash = <P>(entry: Unhashed<P>): Sha256Hex => jcsSha256(hashedPart(entry));

/** Builds the entry that follows `previous` (or the first entry). Payloads must be JSON-safe. */
export function nextEvidenceEntry<P>(
  previous: EvidenceEntry | undefined,
  kind: EvidenceKind,
  payload: P,
  opts: { agentId?: AgentId; at?: Date } = {},
): EvidenceEntry<P> {
  if (!KINDS.includes(kind)) throw new Error(`unknown evidence kind: ${kind}`);
  const unhashed: Unhashed<P> = {
    seq: previous ? previous.seq + 1 : 0,
    at: (opts.at ?? new Date()).toISOString(),
    kind,
    ...(opts.agentId !== undefined ? { agentId: opts.agentId } : {}),
    payload,
    prevHash: previous ? previous.hash : ZERO_HASH,
  };
  return { ...unhashed, hash: evidenceEntryHash(unhashed) };
}

export type ChainCheck =
  | { ok: true; count: number; head: Sha256Hex }
  | { ok: false; seq: number; line: number; reason: string };

/** Checks sequence numbers, links and hashes of the whole log. */
export function verifyEvidenceChain(entries: readonly EvidenceEntry[]): ChainCheck {
  let prev: EvidenceEntry | undefined;
  for (const [i, entry] of entries.entries()) {
    const line = i + 1;
    const fail = (reason: string): ChainCheck => ({ ok: false, seq: entry.seq, line, reason });
    if (entry.seq !== i) return fail(`expected seq ${i}, found ${entry.seq}`);
    if (entry.prevHash !== (prev ? prev.hash : ZERO_HASH)) {
      return fail('prevHash does not match the previous entry');
    }
    if (!isSha256Hex(entry.hash)) return fail('hash is not a SHA-256 in hex');
    const { hash, ...rest } = entry;
    if (evidenceEntryHash(rest) !== hash) return fail('the entry does not match its hash');
    prev = entry;
  }
  return { ok: true, count: entries.length, head: prev ? prev.hash : ZERO_HASH };
}

/** Parses JSONL text. Throws with the line number on a line that is not a JSON object. */
export function parseEvidenceLines(text: string): EvidenceEntry[] {
  const out: EvidenceEntry[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    if (raw.trim() === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error(`evidence line ${i + 1} is not JSON`);
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`evidence line ${i + 1} is not a JSON object`);
    }
    out.push(value as EvidenceEntry);
  }
  return out;
}

/**
 * A log file with one writer. Appends are synchronous and each line is written whole, so a crash
 * leaves at most a truncated last line, which verification reports.
 */
export class EvidenceLog {
  private last: EvidenceEntry | undefined;
  private loaded = false;

  constructor(readonly file: string) {}

  entries(): EvidenceEntry[] {
    return existsSync(this.file) ? parseEvidenceLines(readFileSync(this.file, 'utf8')) : [];
  }

  verify(): ChainCheck {
    return verifyEvidenceChain(this.entries());
  }

  /** Refuses to append to a log whose chain does not verify. */
  append<P>(
    kind: EvidenceKind,
    payload: P,
    opts: { agentId?: AgentId; at?: Date } = {},
  ): EvidenceEntry<P> {
    if (!this.loaded) {
      const check = this.verify();
      if (!check.ok) {
        throw new Error(
          `evidence log ${this.file} is broken at line ${check.line}: ${check.reason}`,
        );
      }
      this.last = this.entries().at(-1);
      this.loaded = true;
    }
    const entry = nextEvidenceEntry(this.last, kind, payload, opts);
    mkdirSync(path.dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(entry) + '\n');
    this.last = entry;
    return entry;
  }

  head(): { seq: number; hash: Sha256Hex } | undefined {
    const last = this.loaded ? this.last : this.entries().at(-1);
    return last ? { seq: last.seq, hash: last.hash } : undefined;
  }
}

export const EVIDENCE_ANCHOR_TYPE = 'evidence-head';

export function evidenceAnchorBytes(head: { seq: number; hash: Sha256Hex }): Uint8Array {
  if (!isSha256Hex(head.hash)) throw new Error('head hash must be a SHA-256 in hex');
  return cborEncode({
    type: EVIDENCE_ANCHOR_TYPE,
    version: 1,
    seq: head.seq,
    hash: Uint8Array.from(Buffer.from(head.hash, 'hex')),
  });
}

export function decodeEvidenceAnchor(bytes: Uint8Array): { seq: number; hash: Sha256Hex } {
  const value = cborDecode(bytes) as Record<string, unknown>;
  if (value?.type !== EVIDENCE_ANCHOR_TYPE || value.version !== 1) {
    throw new Error('not an evidence-head anchor');
  }
  if (!(value.hash instanceof Uint8Array) || value.hash.length !== 32) throw new Error('bad hash');
  return { seq: Number(value.seq), hash: Buffer.from(value.hash).toString('hex') };
}

/** Anchors the log's head on chain with desk-ops and returns the transaction. */
export async function anchorEvidenceHead(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  account: AnchorAccount,
  head: { seq: number; hash: Sha256Hex },
): Promise<TxRef> {
  const { ref } = await registerData(client, links, account, evidenceAnchorBytes(head));
  return ref;
}
