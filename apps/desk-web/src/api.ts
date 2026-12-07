/**
 * Client for the Desk API, proxied at /api. desk-web talks only to the Desk: no evidence file is
 * read directly. The only writes are the apply page's POST /kya/apply and POST /kya/complete.
 *
 * In snapshot mode (src/snapshot.ts) every read comes from the committed copy in snapshot/data
 * and there are no writes.
 */
import type { DrillRecord } from '@kya-desk/kya-core/drill';
import type { AgentWatch } from './watch.js';
import { SNAPSHOT, snapshotFile } from './snapshot.js';
import { loadsOnRail } from './evidence.js';
import type { SnapshotFile, SnapshotMeta } from './snapshot.js';

export interface Health {
  ok: boolean;
  network: string;
  rail: 'plt' | 'cis2' | 'fake';
  sponsorBudget?: {
    account: string;
    balance: string;
    minimum: string;
    low: boolean;
    checkedAt: string;
  } | null;
}

export interface Check {
  id: string;
  passed: boolean;
  detail: string;
  ref?: string;
}

export interface EvidenceEntry {
  seq: number;
  at: string;
  kind: string;
  agentId?: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface EvidenceLog {
  chain: { ok: boolean; count: number; head: string; brokenAt?: number };
  entries: EvidenceEntry[];
}

type Balance =
  { amount: string; tokenId: string; rail: string; readAt: string } | { error: string };

/** How the Desk names an agent: from its registry card, and whether the card's hash matched. */
export interface Display {
  number: number;
  name?: string;
  nameFromVerifiedCard?: boolean;
  /** The watcher's last check; null until it has checked this agent. */
  watch: AgentWatch | null;
}

/** One row of GET /kya/agents. */
export interface AgentRow extends Display {
  agentId: string;
  wallet: string;
  ownerAccount: string;
  tier: 1 | 2 | 3;
  status: string;
  balanceCap: string;
  dailyLoad?: string;
  expiresAt: string;
  approvedAt: string;
  lastDecision: { seq: number; hash: string };
  balance: Balance;
}

export interface AgentsList {
  ok: true;
  rail: string;
  agents: AgentRow[];
}

export interface ListedAgent {
  agentId: string;
  agentWallet: string;
  ownerAccount: string;
  tier: 1 | 2 | 3;
  status: string;
  approvedAt: string;
  /** Tier 1 has no daily load: only the first load at approval. */
  limits: { balanceCap: string; dailyLoad?: string; expiresAt: string };
  mandateHash?: string;
  loads: Array<{ at: string; amount: string; tx: string }>;
  lastDecision: { seq: number; hash: string };
}

export interface AgentView extends Display {
  ok: true;
  agent: ListedAgent;
  balance: Balance;
  decision?: EvidenceEntry;
}

export interface CensusSummary {
  finishedAt: string;
  registry: string;
  summary: { registered: number; passTier1: number; passWithDedicatedWallet?: number };
}

/** Optional Desk views that may not exist yet: undefined when the Desk answers 404. */
export type Maybe<T> = { served: false } | { served: true; data: T | null };

/** One answer: the Desk's live one under /api, or the stored copy in snapshot mode. */
async function read(url: string): Promise<{ status: number; body: () => Promise<unknown> }> {
  if (SNAPSHOT) {
    const file = snapshotFile(url.replace(/^\/api/, ''));
    if (!file) return { status: 404, body: () => Promise.resolve(null) };
    const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`, {
      headers: { accept: 'application/json' },
    });
    if (res.status === 404) return { status: 404, body: () => Promise.resolve(null) };
    if (!res.ok) return { status: res.status, body: () => Promise.resolve(null) };
    const stored = (await res.json()) as SnapshotFile;
    return { status: stored.httpStatus, body: () => Promise.resolve(stored.body) };
  }
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  return { status: res.status, body: () => res.json() as Promise<unknown> };
}

/** A Desk answer that was not 2xx; `status` lets a page tell "not listed" (404) from a failure. */
export class HttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`${url}: HTTP ${status}`);
  }
}

async function get<T>(url: string): Promise<T> {
  const res = await read(url);
  if (res.status < 200 || res.status >= 300) throw new HttpError(url, res.status);
  return (await res.body()) as T;
}

async function maybe<T>(
  url: string,
  pick: (body: Record<string, unknown>) => T | null,
): Promise<Maybe<T>> {
  const res = await read(url);
  if (res.status === 404) {
    // A 404 with a JSON body that says "none yet" means the route exists but has nothing.
    const body = (await res.body().catch(() => null)) as Record<string, unknown> | null;
    return body && body.ok === true ? { served: true, data: null } : { served: false };
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`${url}: HTTP ${res.status}`);
  return { served: true, data: pick((await res.body()) as Record<string, unknown>) };
}

export interface DrillAnswer {
  record: DrillRecord | null;
  /** Unchecked here: drill.ts byHandSteps() keeps the well-formed files for the record. */
  afterDrill: unknown[];
}

export interface TxRef {
  hash: string;
  outcome: 'success' | 'rejected';
  rejectReason?: string;
  explorerUrl: string;
}

export interface DecisionRecord {
  agentId: string;
  agentWallet: string;
  ownerAccount: string;
  tier: number;
  /** already_listed: a Tier 1 application for an agent or wallet the Desk already lists. */
  outcome: 'approved' | 'rejected' | 'already_listed';
  /** With already_listed: the listing that stays as it is. */
  alreadyListed?: { agentId: string; tier: number; decision: { seq: number; hash: string } };
  checks: Check[];
  limits?: { balanceCap: string; dailyLoad?: string; expiresAt: string };
  txs: TxRef[];
  decidedAt: string;
}

/** The Desk's refusal: the request did not get as far as a decision. */
export interface Refusal {
  ok: false;
  status: number;
  error: string;
  checks?: Check[];
}

/** The running Desk: its build and token rail (GET /kya/status). */
export interface DeskStatus {
  commit: string;
  dirty: boolean;
  startedAt: string;
  rail: 'plt' | 'cis2' | 'fake';
  network: string;
  evidenceLog: string;
  /** The rail's token (PLT id, or the CIS-2 contract), when the Desk reports it. */
  token?: unknown;
}

/** Today's self-serve count, as the Desk counts it (GET /kya/self-serve). */
export interface SelfServeToday {
  day: string;
  timeZone: string;
  approved: number;
  max: number;
}

export type Applied =
  | {
      ok: true;
      applicationId: string;
      agentId: string;
      tier: number;
      agentWallet: string;
      ownerAccount: string;
      challenge: { message: string; expiresAt: string };
    }
  | Refusal;

export type Completed =
  | {
      ok: true;
      outcome: DecisionRecord['outcome'];
      failed: Check[];
      record: DecisionRecord;
      evidence: { seq: number; hash: string };
    }
  | Refusal;

/** Posts JSON and returns the Desk's JSON answer, refusals included (they carry checks). */
async function post<T>(url: string, body: unknown): Promise<T> {
  if (SNAPSHOT) throw new Error('This is a read-only snapshot: it sends nothing to the Desk.');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as T | null;
  if (json && typeof json === 'object' && 'ok' in json) return json;
  throw new Error(`${url}: HTTP ${res.status}`);
}

export const api = {
  /** Tier 1 self-serve: asks the Desk for a challenge for the agent's registered wallet. */
  apply: (agentId: string) => post<Applied>('/api/kya/apply', { agentId, tier: 1 }),
  /** Sends the wallet's signature over the challenge; the Desk decides. */
  complete: (applicationId: string, walletSignature: unknown) =>
    post<Completed>('/api/kya/complete', { applicationId, walletSignature }),
  health: () => get<Health>('/api/health'),
  /** The running commit and rail, from GET /kya/status. */
  status: () => maybe<DeskStatus>('/api/kya/status', (b) => b as unknown as DeskStatus),
  agents: () => get<AgentsList>('/api/kya/agents'),
  agent: (agentId: string) => get<AgentView>(`/api/kya/agents/${encodeURIComponent(agentId)}`),
  evidence: (agentId?: string) =>
    get<EvidenceLog>(
      `/api/kya/evidence${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`,
    ),
  /**
   * GET /kya/drill: the newest drill record, and the transfers sent by hand after it
   * (`afterDrill`, read as [] when the Desk does not send it).
   */
  drill: () =>
    maybe<DrillAnswer>('/api/kya/drill', (b) => ({
      record: (b.record as DrillRecord | undefined) ?? null,
      afterDrill: Array.isArray(b.afterDrill) ? (b.afterDrill as unknown[]) : [],
    })),
  /** Today's self-serve count against the cap, from GET /kya/self-serve. */
  selfServe: () =>
    maybe<SelfServeToday>(
      '/api/kya/self-serve',
      (b) => (b.selfServe as SelfServeToday | undefined) ?? null,
    ),
  /** When the snapshot was taken (snapshot mode only). */
  snapshotMeta: async (): Promise<SnapshotMeta> => {
    const res = await fetch(`${import.meta.env.BASE_URL}data/meta.json`, {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`snapshot meta: HTTP ${res.status}`);
    return (await res.json()) as SnapshotMeta;
  },
  /** The newest census summary, from GET /kya/census. */
  census: () =>
    maybe<CensusSummary>('/api/kya/census', (b) => (b.census as CensusSummary | undefined) ?? null),
};

/** The page title: "#1679 · Demo Buyer Agent A", or "#1679" when the card gives no name. */
export function agentTitle(d: Display): { number: string; name?: string; unverified: boolean } {
  return {
    number: `#${d.number}`,
    ...(d.name ? { name: d.name } : {}),
    unverified: d.name !== undefined && d.nameFromVerifiedCard !== true,
  };
}

/** Total loaded from the treasury, from the evidence log's load entries (two decimals). */
export function loadedFromLog(log: EvidenceLog): {
  total: string;
  count: number;
  earlierFake: number;
} {
  return loadsOnRail(log.entries);
}
