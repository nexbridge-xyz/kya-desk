/**
 * One agent's evidence pack, built from the Desk's evidence log alone. Pure: no network, no key,
 * no clock, so the same log gives the same pack byte for byte.
 *
 * The pack holds:
 *   - desk-log.jsonl  the log as it was, byte for byte, from entry 0 to its head. The hash chain
 *                     only verifies from the start, so the agent's entries travel with the
 *                     entries before them; `pnpm evidence:verify` and `pnpm verify --log` check it.
 *   - pack.json       the agent's entries (with their hashes and the rail they ran on), the head
 *                     anchors that cover them, and every transaction they cite.
 *   - README.md       what it is and how to verify it.
 *   - attached files  only if asked for (`--attach`): evidence files the log does not hold, such
 *                     as a record of transfers sent by hand after a drill, copied byte for byte.
 *                     No hash chain or anchor covers them; the README says so.
 *
 * It reads nothing else: not evidence/local/, not key files, not the chain.
 */
import { explorerLinks } from '@kya-desk/kya-core';

export const PACK_FORMAT = 'kya-desk-evidence-pack/1';

export interface LogEntry {
  seq: number;
  at: string;
  kind: string;
  agentId?: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface PackTx {
  hash: string;
  /** CCDExplorer link; absent for FakeRail's simulated transactions. */
  explorerUrl?: string;
  /** FakeRail only: simulated, not on chain (its link started with fake://). */
  simulated?: true;
  /** Where in the entry's payload it sits, e.g. record.txs[2]. */
  path: string;
}

export interface PackEntry {
  seq: number;
  at: string;
  kind: string;
  /** Why the entry is in this pack. */
  why: 'agent' | 'annotation about its entries' | 'rail switch that ended its listing';
  /** `fake` (FakeRail, simulated token operations) or the chain rail the Desk ran on. */
  rail: string;
  hash: string;
  prevHash: string;
  /** The first head anchor whose head is at or after this entry; null while none covers it. */
  anchoredBy: { seq: number; tx: string } | null;
  transactions: PackTx[];
  payload: Record<string, unknown>;
}

export interface PackAnchor {
  seq: number;
  at: string;
  reason: string;
  head: { seq: number; hash: string };
  tx: { hash: string; explorerUrl: string };
}

export interface PackAttachment {
  /** Its file name in the pack. */
  file: string;
  /** The repository file it was copied from, byte for byte. */
  source: string;
  /** The transactions it cites. It is not in the Desk's log: no hash chain or anchor covers it. */
  transactions: PackTx[];
}

export interface EvidencePack {
  format: typeof PACK_FORMAT;
  agent: { number: number; agentId: string };
  log: { file: string; entries: number; head: { seq: number; hash: string } };
  entries: PackEntry[];
  anchors: PackAnchor[];
  unanchored: number[];
  /** Files from outside the log (`--attach`); absent when there are none. */
  attachments?: PackAttachment[];
}

/** A file to attach: its repository path and its text, as read. */
export interface Attached {
  source: string;
  text: string;
}

const PACK_NAMES = new Set(['desk-log.jsonl', 'pack.json', 'README.md']);

const HASH = /^[0-9a-f]{64}$/;

export function parseLog(text: string): LogEntry[] {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.map((line, i) => {
    const e = JSON.parse(line) as LogEntry;
    if (e.seq !== i) throw new Error(`log line ${i + 1} has seq ${e.seq}; the log is not whole`);
    return e;
  });
}

/** Transactions cited anywhere in a payload: objects with a 64-hex `hash`. */
export function transactionsIn(payload: unknown, at = ''): PackTx[] {
  if (Array.isArray(payload)) return payload.flatMap((v, i) => transactionsIn(v, `${at}[${i}]`));
  if (!payload || typeof payload !== 'object') return [];
  const o = payload as Record<string, unknown>;
  const own: PackTx[] = [];
  if (typeof o.hash === 'string' && HASH.test(o.hash) && ('explorerUrl' in o || 'blockHash' in o)) {
    const url = typeof o.explorerUrl === 'string' ? o.explorerUrl : undefined;
    own.push({
      hash: o.hash,
      ...(url?.startsWith('https://') ? { explorerUrl: url } : {}),
      ...(url?.startsWith('fake://') ? { simulated: true as const } : {}),
      path: at || '.',
    });
  }
  return [
    ...own,
    ...Object.entries(o)
      .filter(([k]) => k !== 'head')
      .flatMap(([k, v]) => transactionsIn(v, at ? `${at}.${k}` : k)),
  ];
}

function anchorOf(e: LogEntry): PackAnchor | undefined {
  if (e.kind !== 'anchor') return undefined;
  const p = e.payload as {
    format?: string;
    reason?: string;
    head?: { seq: number; hash: string };
    tx?: { hash: string; explorerUrl?: string };
  };
  if (p.format !== 'KYAH/1' || !p.head || !p.tx) return undefined;
  return {
    seq: e.seq,
    at: e.at,
    reason: p.reason ?? '',
    head: p.head,
    tx: { hash: p.tx.hash, explorerUrl: p.tx.explorerUrl ?? explorerLinks().tx(p.tx.hash) },
  };
}

export function buildEvidencePack(o: {
  logText: string;
  logFile: string;
  agentNumber: number;
  agentId: string;
  attachments?: readonly Attached[];
}): EvidencePack {
  const log = parseLog(o.logText);
  const head = log.at(-1);
  if (!head) throw new Error('the evidence log is empty');

  // The rail each entry ran on: FakeRail until the first rail.switch, then its `to`.
  const rails: string[] = [];
  let rail = 'fake';
  for (const e of log) {
    if (e.kind === 'rail.switch') {
      const to = (e.payload as { to?: unknown }).to;
      if (typeof to === 'string') rail = to;
    }
    rails[e.seq] = rail;
  }

  const own = new Set(log.filter((e) => e.agentId === o.agentId).map((e) => e.seq));
  const picked: Array<[LogEntry, PackEntry['why']]> = [];
  for (const e of log) {
    if (e.kind === 'annotation' && e.agentId !== o.agentId) {
      const about = (e.payload as { about?: unknown }).about;
      if (Array.isArray(about) && about.some((s) => own.has(Number(s)))) {
        picked.push([e, 'annotation about its entries']);
      }
      continue;
    }
    if (own.has(e.seq)) {
      picked.push([e, 'agent']);
      continue;
    }
    if (e.kind === 'rail.switch') {
      const ended = (e.payload as { endedListings?: Array<{ agentId?: string }> }).endedListings;
      if (ended?.some((l) => l.agentId === o.agentId))
        picked.push([e, 'rail switch that ended its listing']);
    }
  }
  if (!own.size) throw new Error(`the log has no entries for #${o.agentNumber} (${o.agentId})`);

  const anchors = log.map(anchorOf).filter((a): a is PackAnchor => a !== undefined);
  const coverOf = (seq: number) => anchors.find((a) => a.head.seq >= seq) ?? null;
  for (const a of anchors) {
    const at = log[a.head.seq];
    if (!at || at.hash !== a.head.hash) {
      throw new Error(
        `anchor #${a.seq} names head #${a.head.seq} with a hash the log does not have`,
      );
    }
  }

  const entries: PackEntry[] = picked.map(([e, why]) => {
    const cover = coverOf(e.seq);
    return {
      seq: e.seq,
      at: e.at,
      kind: e.kind,
      why,
      rail: rails[e.seq]!,
      hash: e.hash,
      prevHash: e.prevHash,
      anchoredBy: cover ? { seq: cover.seq, tx: cover.tx.hash } : null,
      transactions: transactionsIn(e.payload),
      payload: e.payload,
    };
  });
  const used = new Set(entries.map((e) => e.anchoredBy?.seq).filter((s) => s !== undefined));
  const attachments = (o.attachments ?? []).map((a): PackAttachment => {
    const file = a.source.split('/').pop() ?? '';
    if (!file || PACK_NAMES.has(file)) throw new Error(`${a.source}: not a name a pack can attach`);
    return { file, source: a.source, transactions: transactionsIn(JSON.parse(a.text)) };
  });
  const names = attachments.map((a) => a.file);
  if (new Set(names).size !== names.length) throw new Error('two attachments with one file name');
  return {
    format: PACK_FORMAT,
    agent: { number: o.agentNumber, agentId: o.agentId },
    log: { file: o.logFile, entries: log.length, head: { seq: head.seq, hash: head.hash } },
    entries,
    anchors: anchors.filter((a) => used.has(a.seq)),
    unanchored: entries.filter((e) => !e.anchoredBy).map((e) => e.seq),
    ...(attachments.length ? { attachments } : {}),
  };
}

export function packReadme(p: EvidencePack): string {
  const n = p.agent.number;
  const counts = new Map<string, number>();
  for (const e of p.entries) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const kinds = [...counts].map(([k, c]) => `${c} ${k}`).join(', ');
  const fake = p.entries.filter((e) => e.rail === 'fake').map((e) => `#${e.seq}`);
  const att = p.attachments ?? [];
  const attachFlags = att.map((a) => ` --attach ${a.source}`).join('');
  const lines = [
    `# Evidence pack: agent #${n}`,
    '',
    `Agent #${n} (\`${p.agent.agentId}\`) in the CIS-8004 registry, as the KYA Desk recorded it on`,
    `testnet. Made by \`pnpm evidence:export --agent ${n}${attachFlags}\` from \`${p.log.file}\` at its entry`,
    `#${p.log.head.seq} (head \`${p.log.head.hash}\`). Read-only: no keys and no network were used,`,
    'and it holds no personal data (owner proofs are results, not attributes).',
    '',
    '## Files',
    '',
    '| File | What it is |',
    '| --- | --- |',
    `| \`desk-log.jsonl\` | The Desk's evidence log, byte for byte, entries #0 to #${p.log.head.seq}. The hash chain verifies only from entry #0, so the agent's entries come with the entries before them. |`,
    `| \`pack.json\` | The agent's ${p.entries.length} entries (${kinds}): each with its hash, the previous entry's hash, the rail it ran on, the head anchor that covers it and the transactions it cites; and the ${p.anchors.length} head anchor(s) that cover them. |`,
    ...att.map(
      (a) =>
        `| \`${a.file}\` | Attached: a copy, byte for byte, of \`${a.source}\`, which the evidence log does not hold. No hash chain or head anchor covers it; it cites ${a.transactions.length} transaction(s), listed in \`pack.json\` under \`attachments\`. |`,
    ),
    '',
    fake.length
      ? `Entries ${fake.join(', ')} ran on FakeRail (\`rail: "fake"\`): token operations were simulated before KYAJPY was issued, and their links start with \`fake://\`. Registry reads, signatures, owner proofs and anchors were live on testnet.`
      : 'Every entry ran on a chain rail.',
    '',
    '## How to verify it',
    '',
    'From a checkout of the KYA Desk repository (`pnpm install` first), with this folder at `<pack>`',
    '(a path from the repository root, e.g. `docs/examples/evidence-pack-1679`):',
    '',
    '1. The hash chain, offline:',
    '',
    '   ```sh',
    '   pnpm evidence:verify <pack>/desk-log.jsonl',
    '   ```',
    '',
    `   Expect \`OK\` with ${p.log.entries} entries and head \`${p.log.head.hash}\`. Every hash in`,
    '   `pack.json` must appear in this file at the same `seq`.',
    '',
    '2. The head anchors on chain: for each anchor in `pack.json`,',
    '',
    '   ```sh',
    ...p.anchors.map((a) => `   pnpm anchor:show ${a.tx.hash}`),
    '   ```',
    '',
    '   It reads the `RegisterData` transaction from testnet and decodes `KYAH/1`: the head sequence',
    "   number and hash must equal the anchor's `head` in `pack.json` and the entry with that `seq`",
    '   in `desk-log.jsonl`. Since each entry hashes the one before it, an anchored head fixes every',
    '   entry up to it.',
    '',
    '3. Everything at once, against the chain:',
    '',
    '   ```sh',
    '   pnpm verify --log <pack>/desk-log.jsonl',
    '   ```',
    '',
    '   The hash chain, every anchor, and, after the rail switch, every transaction the log records',
    '   and the allow-list and deny-list state. Expect `verify: ok`. The list state is compared with',
    "   the token as it is today, so on an older pack the Desk's later actions show up as",
    '   differences: export a fresh pack for this step.',
    '',
    ...(att.length
      ? [
          '4. The attached file(s), which the steps above do not cover: compare each with the',
          "   repository's copy, from the repository root, then open each transaction it cites; the",
          '   outcome on CCDExplorer must be the one the file records.',
          '',
          '   ```sh',
          ...att.map((a) => `   cmp <pack>/${a.file} ${a.source}`),
          '   ```',
          '',
          ...att.flatMap((a) =>
            a.transactions.map(
              (t) =>
                `   - \`${a.file}\` \`${t.path}\`: [${t.hash.slice(0, 10)}…](${t.explorerUrl ?? explorerLinks().tx(t.hash)})`,
            ),
          ),
          '',
        ]
      : []),
    p.unanchored.length
      ? `Not anchored yet when the pack was made: ${p.unanchored.map((s) => `#${s}`).join(', ')}. The next head anchor covers them; a newer pack shows it.`
      : 'Every entry in this pack is covered by a head anchor.',
    '',
  ];
  return lines.join('\n');
}

/** The pack's files, by name: deterministic for a given log and attached files. */
export function packFiles(
  p: EvidencePack,
  logText: string,
  attached: readonly Attached[] = [],
): Record<string, string> {
  if (!logText.endsWith('\n')) throw new Error('the log does not end with a newline; copy refused');
  const files: Record<string, string> = {
    'desk-log.jsonl': logText,
    'pack.json': `${JSON.stringify(p, null, 2)}\n`,
    'README.md': packReadme(p),
  };
  for (const a of p.attachments ?? []) {
    const text = attached.find((x) => x.source === a.source)?.text;
    if (text === undefined) throw new Error(`${a.source}: the attached text is missing`);
    files[a.file] = text;
  }
  return files;
}
