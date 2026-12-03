/**
 * Read-only client for the Desk API (proxied at /api) and the evidence files (/files).
 * The shapes mirror what the Desk returns today; the UI only reads, never writes.
 */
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

export interface ListedAgent {
  agentId: string;
  agentWallet: string;
  ownerAccount: string;
  tier: 1 | 2 | 3;
  status: string;
  approvedAt: string;
  limits: { balanceCap: string; dailyLoad: string; expiresAt: string };
  mandateHash?: string;
  loads: Array<{ at: string; amount: string; tx: string }>;
  lastDecision: { seq: number; hash: string };
}

export interface AgentView {
  ok: true;
  agent: ListedAgent;
  balance: { amount: string; tokenId: string; rail: string; readAt: string } | { error: string };
  decision?: EvidenceEntry;
}

export interface CensusFile {
  file: string | null;
  body?: {
    finishedAt: string;
    newestTokenNumber: string;
    summary: {
      registered: number;
      active: number;
      passTier1: number;
      stoppedAt: Record<string, number>;
    };
  };
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  health: () => get<Health>('/api/health'),
  evidence: (agentId?: string) =>
    get<EvidenceLog>(`/api/evidence${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`),
  agent: (agentId: string) => get<AgentView>(`/api/kya/agents/${encodeURIComponent(agentId)}`),
  census: () => get<CensusFile>('/files/census'),
  drill: () => get<{ file: string | null; body?: unknown }>('/files/drill'),
};

/** The agents this Desk has decided on, in the order of their first decision. */
export function agentIdsIn(log: EvidenceLog): string[] {
  const ids: string[] = [];
  for (const e of log.entries) if (e.agentId && !ids.includes(e.agentId)) ids.push(e.agentId);
  return ids;
}
