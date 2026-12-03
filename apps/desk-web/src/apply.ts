/**
 * The apply page's logic, kept apart from React so it can be tested. The page uses only the
 * Desk's POST /kya/apply and POST /kya/complete; it never asks for a private key or seed phrase.
 */
import type { DecisionRecord, EvidenceEntry, TxRef } from './api.js';

/**
 * Tier 1 self-serve limits, as the Desk enforces them (kya-core config: selfServe.firstLoad and
 * selfServe.maxNewAgentsPerDay). A unit test checks they still match.
 */
export const SELF_SERVE = { firstLoad: '500', maxNewAgentsPerDay: 20 } as const;

/** The Desk on localhost, for the curl example. */
export const DESK_URL = 'http://127.0.0.1:8410';

/** "1679", "#1679" or the 16-hex registry token id, as the Desk accepts them. */
export function agentInputOk(value: string): boolean {
  const v = value.trim();
  return /^[0-9a-f]{16}$/.test(v) || /^#?\d{1,19}$/.test(v);
}

/** The Desk's own count: distinct agents with an approved decision logged on this UTC day. */
export function approvedOn(entries: readonly EvidenceEntry[], day: string): number {
  const agents = new Set<string>();
  for (const e of entries) {
    const outcome = (e.payload as { record?: { outcome?: unknown } }).record?.outcome;
    if (e.kind === 'decision' && outcome === 'approved' && e.at.startsWith(day) && e.agentId) {
      agents.add(e.agentId);
    }
  }
  return agents.size;
}

/** The decision the Desk logged for this application, if it has decided. */
export function decisionFor(
  entries: readonly EvidenceEntry[],
  applicationId: string,
): { seq: number; record: DecisionRecord } | undefined {
  for (const e of entries) {
    if (e.kind !== 'decision') continue;
    const p = e.payload as { applicationId?: unknown; record?: DecisionRecord };
    if (p.applicationId === applicationId && p.record) return { seq: e.seq, record: p.record };
  }
  return undefined;
}

/** The first load the Desk logged for this application: its amount and transaction. */
export function loadFor(
  entries: readonly EvidenceEntry[],
  applicationId: string,
): { amount: string; hash: string } | undefined {
  for (const e of entries) {
    if (e.kind !== 'load') continue;
    const p = e.payload as { applicationId?: unknown; amount?: unknown; tx?: { hash?: unknown } };
    if (
      p.applicationId === applicationId &&
      typeof p.amount === 'string' &&
      typeof p.tx?.hash === 'string'
    ) {
      return { amount: p.amount, hash: p.tx.hash };
    }
  }
  return undefined;
}

export interface TxRow {
  what: 'allow list' | 'first load' | 'transaction';
  amount?: string;
  tx: TxRef;
}

/**
 * Names each transaction of an approval. A Tier 1 decision makes at most two: the allow-list
 * entry and the first load (matched by hash against the load entry).
 */
export function txRows(record: DecisionRecord, load?: { amount: string; hash: string }): TxRow[] {
  return record.txs.map((tx) => {
    if (load && tx.hash === load.hash) return { what: 'first load', amount: load.amount, tx };
    return { what: record.tier === 1 ? 'allow list' : 'transaction', tx };
  });
}

/** The same flow as two curl calls. The signature is made by the agent, in its own process. */
export function curlExample(agent: string, applicationId?: string): string {
  const id = agent.trim() || '1679';
  return [
    '# 1. Ask for a challenge (Tier 1, self-serve)',
    `curl -s ${DESK_URL}/kya/apply \\`,
    "  -H 'content-type: application/json' \\",
    `  -d '{"agentId":"${id}","tier":1}'`,
    '',
    '# 2. The agent signs challenge.message with its wallet,',
    '#    then sends only the signature',
    `curl -s ${DESK_URL}/kya/complete \\`,
    "  -H 'content-type: application/json' \\",
    `  -d '{"applicationId":"${applicationId ?? 'app-…'}",`,
    `       "walletSignature":{"0":{"0":"<signature hex>"}}}'`,
  ].join('\n');
}

/** The Concordium Browser Wallet's injected API: only the two calls this page makes. */
export interface BrowserWallet {
  requestAccounts(): Promise<string[]>;
  signMessage(account: string, message: string): Promise<unknown>;
}

/** The wallet injects window.concordium shortly after load; waits up to `ms` for it. */
export async function findBrowserWallet(ms = 1_000): Promise<BrowserWallet | undefined> {
  const get = () => (window as unknown as { concordium?: BrowserWallet }).concordium;
  const deadline = Date.now() + ms;
  while (!get() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  return get();
}
