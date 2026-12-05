/**
 * Rebuilds the Desk's listed agents from its evidence log at startup.
 *
 * The evidence log is the Desk's record, and it outlives restarts. On FakeRail, which keeps its
 * state in memory, the token effects are replayed too: every approved wallet goes back on the
 * allow list and every load is transferred again, so balances match the log. On a chain rail the
 * token state is already on chain and is not touched.
 *
 * Listings and loads come only from the log, never from the Desk's state file. A rail.switch entry
 * ends every listing before it: only the entries after the last switch build listings and loads
 * (and are replayed on FakeRail), and applications opened before it are dropped. Used mandate
 * nonces count from the whole log, before and after any switch, whatever the state file holds.
 */
import { parseAmount } from '@kya-desk/kya-core';
import type {
  EvidenceEntry,
  FakeRail,
  FreezeRecord,
  RailSwitchPayload,
  RailToken,
  TokenRail,
} from '@kya-desk/kya-core';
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
  /** The rail the log's latest token steps ran on: the last rail.switch's `to`, else fake. */
  logRail: TokenRail['kind'];
  /** Applications opened before the last rail.switch, dropped from the state file. */
  droppedApplications: number;
}

/** Index of the last rail.switch entry, or -1. */
export function lastRailSwitch(entries: readonly EvidenceEntry[]): number {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]?.kind === 'rail.switch') return i;
  return -1;
}

/** The rail the log's token steps run on now: the last switch's target, or fake before any. */
export function railOfLog(entries: readonly EvidenceEntry[]): TokenRail['kind'] {
  const i = lastRailSwitch(entries);
  return i < 0 ? 'fake' : (entries[i]!.payload as RailSwitchPayload).to;
}

/** The token the last rail.switch names; undefined before any switch or in an entry without one. */
export function tokenOfLog(entries: readonly EvidenceEntry[]): RailToken | undefined {
  const i = lastRailSwitch(entries);
  return i < 0 ? undefined : (entries[i]!.payload as RailSwitchPayload).token;
}

/**
 * Why this Desk must not write after the log's last switch, or undefined when it may: the log's
 * steps run on another rail, or the switch names another token or network than the Desk's.
 */
export function logMismatch(
  entries: readonly EvidenceEntry[],
  token: RailToken,
): string | undefined {
  const logRail = railOfLog(entries);
  if (logRail !== token.rail) {
    return (
      `The evidence log's token steps run on ${logRail}, and this Desk runs ${token.rail}. ` +
      `Stop the Desk and record the switch first: pnpm evidence:switch-rail --to ${token.rail}`
    );
  }
  const logged = tokenOfLog(entries);
  if (logged && JSON.stringify(logged) !== JSON.stringify(token)) {
    return `The evidence log's last switch names the token ${JSON.stringify(logged)}, and this Desk uses ${JSON.stringify(token)}.`;
  }
  return undefined;
}

export async function restoreFromEvidence(
  entries: readonly EvidenceEntry[],
  store: DeskStore,
  rail: TokenRail,
  decimals: number,
): Promise<RestoreSummary> {
  const fake = rail.kind === 'fake' ? (rail as FakeRail) : undefined;
  let loads = 0;
  const from = lastRailSwitch(entries) + 1;
  store.clearAgents();
  // Applications opened before the switch were for the old rail: they never complete.
  const droppedApplications = from > 0 ? store.dropApplicationsBefore(entries[from - 1]!.at) : 0;
  for (const [i, e] of entries.entries()) {
    if (e.kind === 'decision') {
      const p = e.payload as DecisionPayload;
      const r = p.record;
      if (p.mandateNonce && !store.mandateNonceUsed(p.mandateNonce)) {
        store.useMandateNonce(p.mandateNonce);
      }
      // Entries written before the log kept nonces still name the accepted mandate's hash.
      if (r?.outcome === 'approved' && r.mandateHash) store.useMandateHash(r.mandateHash);
      if (i < from) continue;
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
    } else if ((e.kind === 'freeze' || e.kind === 'offboard') && e.agentId && i >= from) {
      // A stopped listing stays stopped across restarts; a later approval lists it again.
      const p = e.payload as FreezeRecord;
      const agent = store.agent(e.agentId);
      if (!agent || (p.tx && p.tx.outcome !== 'success')) continue;
      store.putAgent({
        ...agent,
        status: e.kind === 'freeze' ? 'frozen' : 'offboarded',
        stopped: { trigger: p.trigger.kind, at: p.triggeredAt },
      });
      if (fake && e.kind === 'freeze' && !(await fake.isDenied(agent.agentWallet))) {
        await fake.deny(agent.agentWallet);
      }
      if (fake && e.kind === 'offboard' && (await fake.isAllowed(agent.agentWallet))) {
        await fake.disallow(agent.agentWallet);
      }
    } else if (e.kind === 'load' && e.agentId && i >= from) {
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
  return {
    agents: store.agents().length,
    loads,
    railReplayed: fake !== undefined,
    logRail: railOfLog(entries),
    droppedApplications,
  };
}
