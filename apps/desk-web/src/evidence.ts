/**
 * What the evidence log says, in words: one summary per entry, the loads with any annotation that
 * explains them, and the counts on the overview. Pure functions over the Desk's evidence entries.
 */
import { railTokenOf } from './rail.js';
import type { RailToken } from './rail.js';
import type { AgentRow, Check, EvidenceEntry } from './api.js';
import { yenShort } from './format.js';

type Tx = { hash?: string; explorerUrl?: string; finalizedAt?: string };
type DecisionRecord = { tier?: number; outcome?: string; checks?: Check[]; decidedAt?: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const txOf = (p: Record<string, unknown>): Tx | undefined =>
  p.tx && typeof p.tx === 'object' ? p.tx : undefined;
export const isFakeTx = (tx: Tx | undefined): boolean =>
  tx?.explorerUrl?.startsWith('fake://') ?? false;

/** The first sentence of a text, without its full stop. */
export function firstSentence(text: string): string {
  const line = text.split('\n')[0]!.trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(line);
  return (m ? m[1]! : line).replace(/\.$/, '');
}

export function decisionOf(e: EvidenceEntry): DecisionRecord | undefined {
  if (e.kind !== 'decision') return undefined;
  const r = e.payload.record;
  return r && typeof r === 'object' ? r : undefined;
}

/** What an entry did, in a few words: "approved Tier 2, 15/15", "load ¥10,000". FakeRail is a chip. */
export function entrySummary(e: EvidenceEntry): string {
  const p = e.payload;
  switch (e.kind) {
    case 'decision': {
      const r = decisionOf(e);
      if (!r) return 'decision';
      const checks = r.checks ?? [];
      const passed = checks.filter((c) => c.passed).length;
      const verb =
        r.outcome === 'approved'
          ? 'approved'
          : r.outcome === 'rejected'
            ? 'refused'
            : r.outcome === 'already_listed'
              ? 'already listed'
              : (r.outcome ?? 'decided');
      const failed = checks.find((c) => !c.passed);
      return `${verb} Tier ${r.tier ?? '?'}, ${passed}/${checks.length}${failed ? ` · failed ${failed.id}` : ''}`;
    }
    case 'load': {
      const amount = str(p.amount);
      return `load ${amount ? yenShort(amount) : '?'}`;
    }
    case 'annotation':
      return firstSentence(str(p.text) ?? 'annotation');
    case 'anchor':
      return 'anchored log head';
    case 'rail.switch': {
      const sw = railSwitchOf(e);
      return sw
        ? `rail switch ${sw.from} → ${sw.to} · ${sw.endedListings.length} listings ended`
        : 'rail switch';
    }
    default: {
      const why = str(p.reason) ?? str(p.text);
      return why ? `${e.kind}: ${firstSentence(why)}` : e.kind;
    }
  }
}

/** Annotations that name this entry in their `about` list. */
export function annotationsAbout(entries: readonly EvidenceEntry[], seq: number): EvidenceEntry[] {
  return entries.filter(
    (e) =>
      e.kind === 'annotation' && Array.isArray(e.payload.about) && e.payload.about.includes(seq),
  );
}

export interface LoadRow {
  seq: number;
  at: string;
  amount: string;
  tx?: Tx;
  /** Loads for this agent on the same UTC day, this one included, went above the daily load. */
  aboveDailyLoad: boolean;
  /** The annotations that explain this load. */
  notes: EvidenceEntry[];
}

const minor = (amount: string): bigint => {
  const m = /^(\d+)\.(\d{2})$/.exec(amount);
  return m ? BigInt(m[1]! + m[2]!) : 0n;
};

/** The agent's loads, newest first, each marked if the day's total went above the daily load. */
export function loadRows(
  entries: readonly EvidenceEntry[],
  dailyLoad: string | undefined,
): LoadRow[] {
  const limit = dailyLoad ? minor(dailyLoad) : undefined;
  const perDay = new Map<string, bigint>();
  const rows: LoadRow[] = [];
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (e.kind !== 'load') continue;
    const amount = str(e.payload.amount) ?? '0.00';
    const day = e.at.slice(0, 10);
    const total = (perDay.get(day) ?? 0n) + minor(amount);
    perDay.set(day, total);
    const tx = txOf(e.payload);
    rows.push({
      seq: e.seq,
      at: e.at,
      amount,
      ...(tx ? { tx } : {}),
      aboveDailyLoad: limit !== undefined && total > limit,
      notes: annotationsAbout(entries, e.seq),
    });
  }
  return rows.reverse();
}

export interface OverviewCounts {
  listed: number;
  /** Applications the Desk refused (decision entries with outcome rejected). */
  refused: number;
  /** Listed agents whose wallet the watcher saw on the deny list. */
  frozen: number;
  lastAnchor?: { seq: number; at: string; tx?: Tx };
}

export function overviewCounts(
  agents: readonly AgentRow[],
  entries: readonly EvidenceEntry[],
): OverviewCounts {
  const anchor = [...entries].reverse().find((e) => e.kind === 'anchor');
  const tx = anchor ? txOf(anchor.payload) : undefined;
  return {
    listed: agents.filter((a) => a.status === 'active').length,
    refused: entries.filter((e) => decisionOf(e)?.outcome === 'rejected').length,
    frozen: agents.filter((a) => a.status === 'frozen' || a.watch?.denyListed === true).length,
    ...(anchor ? { lastAnchor: { seq: anchor.seq, at: anchor.at, ...(tx ? { tx } : {}) } } : {}),
  };
}

/** A rail.switch entry's payload: the Desk's token steps moved from one rail to another. */
export interface RailSwitch {
  from: string;
  to: string;
  endedListings: Array<{ agentId: string; agentWallet: string; tier: number }>;
  note: string;
  /** The new rail's token, when the entry names it. */
  token?: RailToken;
}

export function railSwitchOf(e: EvidenceEntry): RailSwitch | undefined {
  if (e.kind !== 'rail.switch') return undefined;
  const p = e.payload as Partial<RailSwitch>;
  if (typeof p.from !== 'string' || typeof p.to !== 'string') return undefined;
  return {
    from: p.from,
    to: p.to,
    endedListings: Array.isArray(p.endedListings) ? p.endedListings : [],
    note: typeof p.note === 'string' ? p.note : '',
    ...(railTokenOf(p.token) ? { token: railTokenOf(p.token) } : {}),
  };
}

/**
 * Entries before the first switch away from the fake rail ran on FakeRail: their token steps were
 * a test double. Returns that switch's seq (entries with a lower seq are FakeRail), or undefined
 * when the log has no such switch.
 */
export function fakeRailBefore(entries: readonly EvidenceEntry[]): number | undefined {
  return entries.find((e) => railSwitchOf(e)?.from === 'fake')?.seq;
}

/** A transaction an entry names, with its CCDExplorer link. */
export interface ChainLink {
  hash: string;
  href: string;
}

const CCDEXPLORER = /^https:\/\/ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64}$/;

/**
 * The on-chain transactions an entry names (its tx, or its decision's txs), with their CCDExplorer
 * links. Only testnet CCDExplorer transaction links count; fake:// hashes never do. The caller
 * decides whether the entry ran on chain at all (see fakeRailBefore).
 */
export function chainLinks(e: EvidenceEntry): ChainLink[] {
  const p = e.payload;
  const record: { txs?: unknown } = p.record && typeof p.record === 'object' ? p.record : {};
  const txs: unknown[] = Array.isArray(record.txs) ? record.txs : [];
  const candidates: unknown[] = [p.tx, ...txs];
  const out: ChainLink[] = [];
  for (const c of candidates) {
    const t = c && typeof c === 'object' ? (c as Tx) : undefined;
    if (t?.hash && t.explorerUrl && CCDEXPLORER.test(t.explorerUrl)) {
      if (!out.some((o) => o.hash === t.hash)) out.push({ hash: t.hash, href: t.explorerUrl });
    }
  }
  return out;
}

/** A real testnet transaction in a FakeRail entry, named for what it was. */
export interface LabelledLink extends ChainLink {
  label: string;
}

/**
 * Every on-chain transaction an entry names, each named for what it did. Entry kinds name their
 * one tx (load, freeze, log anchor). A decision's txs come in the Desk's order (apps/desk
 * desk.ts): the owner-proof request anchor (the tx the owner.proof check names), on a Tier 2+
 * approval the proof audit, then the allow list, then the first load (the tx a load entry repeats).
 * `loadTxs` holds the hashes of the log's load entries.
 */
export function labelledLinks(
  e: EvidenceEntry,
  loadTxs: ReadonlySet<string> = new Set(),
): LabelledLink[] {
  const links = chainLinks(e);
  const byKind: Record<string, string> = {
    load: 'load',
    freeze: 'freeze',
    unfreeze: 'unfreeze',
    anchor: 'log anchor',
    offboard: 'allow list removal',
  };
  if (e.kind !== 'decision') {
    return links.map((l) => ({ ...l, label: byKind[e.kind] ?? 'tx' }));
  }
  const r = decisionOf(e);
  const checks = r?.checks ?? [];
  const proofRef = checks.find((c) => c.id === 'owner.proof')?.ref;
  const hasProof = checks.some((c) => c.id.startsWith('owner.'));
  const approved = r?.outcome === 'approved';
  let auditNamed = false;
  return links.map((l) => {
    let label = 'tx';
    if (proofRef && proofRef.endsWith(l.hash)) label = 'proof anchor';
    else if (loadTxs.has(l.hash)) label = 'load';
    else if (hasProof && r?.outcome !== 'rejected' && !auditNamed) {
      label = 'proof audit';
      auditNamed = true;
    } else if (approved) label = 'allow list';
    return { ...l, label };
  });
}

/** The tx hashes of the log's load entries, so a decision's first load is named as such. */
export function loadTxHashes(entries: readonly EvidenceEntry[]): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    const h = e.kind === 'load' ? txOf(e.payload)?.hash : undefined;
    if (h) out.add(h);
  }
  return out;
}

/**
 * The real testnet transactions in an entry that ran on FakeRail. Its token steps were simulated
 * (fake:// hashes, never linked), but a Tier 2 decision also anchored the owner's proof on chain:
 * the proof request, which the owner.proof check names, and, on approval, the Desk's audit record.
 */
export function realTxsOnFakeRail(e: EvidenceEntry): LabelledLink[] {
  return labelledLinks(e).map((l) => ({
    ...l,
    label: `${l.label} (testnet tx)`,
  }));
}

/**
 * Loads after the last rail switch (on the rail the balances are on), and how many earlier loads
 * ran on FakeRail before it and are not counted.
 */
export function loadsOnRail(entries: readonly EvidenceEntry[]): {
  total: string;
  count: number;
  earlierFake: number;
} {
  const lastSwitch = [...entries].reverse().find((e) => e.kind === 'rail.switch')?.seq ?? -1;
  const loads = entries.filter((e) => e.kind === 'load');
  const counted = loads.filter((e) => e.seq > lastSwitch);
  let m = 0n;
  for (const e of counted) m += minor(str(e.payload.amount) ?? '0.00');
  return {
    total: `${m / 100n}.${(m % 100n).toString().padStart(2, '0')}`,
    count: counted.length,
    earlierFake: loads.length - counted.length,
  };
}

/** The freeze entry for an agent whose trigger was a registry revocation, if any. */
export function registryRevocationFreeze(
  entries: readonly EvidenceEntry[],
  agentId: string,
): EvidenceEntry | undefined {
  return entries.find(
    (e) =>
      e.kind === 'freeze' &&
      e.agentId === agentId &&
      (e.payload.trigger as { kind?: unknown } | undefined)?.kind === 'registry.revoked',
  );
}
