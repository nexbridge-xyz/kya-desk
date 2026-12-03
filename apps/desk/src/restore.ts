/**
 * Rebuilds the Desk's listed agents from its evidence log at startup.
 *
 * The evidence log is the Desk's record, and it outlives restarts. On FakeRail, which keeps its
 * state in memory, the token effects are replayed too: every approved wallet goes back on the
 * allow list and every load is transferred again, so balances match the log. On a chain rail the
 * token state is already on chain and is not touched.
 */
import { parseAmount } from '@kya-desk/kya-core';
import type { EvidenceEntry, FakeRail, TokenRail } from '@kya-desk/kya-core';
import type { ListedAgent } from './store.js';
import type { DeskStore } from './store.js';

interface DecisionPayload {
  record?: {
    agentId: string;
    agentWallet: string;
    ownerAccount: string;
    tier: ListedAgent['tier'];
    outcome: string;
    limits?: ListedAgent['limits'];
    mandateHash?: string;
    decidedAt: string;
  };
  mandateNonce?: string;
}

interface LoadPayload {
  wallet: string;
  amount: string;
  tx: { hash: string };
  /** When the load was sent; older entries do not have it and use the entry's time. */
  at?: string;
}

export interface RestoreSummary {
  agents: number;
  loads: number;
  railReplayed: boolean;
}

export async function restoreFromEvidence(
  entries: readonly EvidenceEntry[],
  store: DeskStore,
  rail: TokenRail,
  decimals: number,
): Promise<RestoreSummary> {
  const fake = rail.kind === 'fake' ? (rail as FakeRail) : undefined;
  let loads = 0;
  for (const e of entries) {
    if (e.kind === 'decision') {
      const p = e.payload as DecisionPayload;
      const r = p.record;
      if (p.mandateNonce && !store.mandateNonceUsed(p.mandateNonce)) {
        store.useMandateNonce(p.mandateNonce);
      }
      if (!r || r.outcome !== 'approved' || !r.limits) continue;
      const previous = store.agent(r.agentId);
      store.putAgent({
        agentId: r.agentId,
        agentWallet: r.agentWallet,
        ownerAccount: r.ownerAccount,
        tier: r.tier,
        status: 'active',
        approvedAt: r.decidedAt,
        limits: r.limits,
        ...(r.mandateHash ? { mandateHash: r.mandateHash } : {}),
        loads: previous?.loads ?? [],
        lastDecision: { seq: e.seq, hash: e.hash },
      });
      if (fake && !(await fake.isAllowed(r.agentWallet))) await fake.allow(r.agentWallet);
    } else if (e.kind === 'load' && e.agentId) {
      const p = e.payload as LoadPayload;
      const agent = store.agent(e.agentId);
      if (!agent) continue;
      store.putAgent({
        ...agent,
        loads: [...agent.loads, { at: p.at ?? e.at, amount: p.amount, tx: p.tx.hash }],
      });
      loads += 1;
      if (fake) await fake.transfer({ to: p.wallet, amount: parseAmount(p.amount, decimals) });
    }
  }
  return { agents: store.agents().length, loads, railReplayed: fake !== undefined };
}
