/**
 * `pnpm verify`'s comparison of the Desk's evidence log with the token's state on chain.
 *
 * From the entries after the last rail.switch it builds what the chain should show: each listed
 * wallet allow-listed (active), on the deny list (frozen) or off the allow list (offboarded).
 * Then it reads every candidate account on the rail and reports each difference. A PLT's lists
 * cannot be enumerated, so the candidates are every wallet the log names plus every account the
 * project knows (evidence/accounts.json); an account outside both is not seen.
 *
 * The known gap it exists for: the Desk writes a decision after its chain actions, so a crash
 * between them leaves a wallet on the allow list (or loaded) with no decision in the log. That
 * wallet shows up here as "allow-listed with no listing in the log".
 */
import type { EvidenceEntry, FreezeRecord, RailSwitchPayload, TokenRail } from '@kya-desk/kya-core';

export interface ExpectedListing {
  agentId: string;
  wallet: string;
  tier: number;
  status: 'active' | 'frozen' | 'offboarded';
  /** The seq of the entry that set this status. */
  seq: number;
}

export interface Finding {
  severity: 'error' | 'warning';
  account: string;
  message: string;
}

/** The entries after the last rail.switch, and that switch. */
export function sinceSwitch(entries: readonly EvidenceEntry[]): {
  from: number;
  rail: TokenRail['kind'];
  entries: readonly EvidenceEntry[];
} {
  let last = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]?.kind === 'rail.switch') {
      last = i;
      break;
    }
  }
  const rail = last < 0 ? 'fake' : (entries[last]!.payload as RailSwitchPayload).to;
  return { from: last + 1, rail, entries: entries.slice(last + 1) };
}

/** What the chain should show for each wallet the log lists, from the entries since the switch. */
export function expectedListings(entries: readonly EvidenceEntry[]): Map<string, ExpectedListing> {
  const byWallet = new Map<string, ExpectedListing>();
  const walletOf = new Map<string, string>();
  for (const e of entries) {
    if (e.kind === 'decision') {
      const r = (
        e.payload as {
          record?: { agentId: string; agentWallet: string; tier: number; outcome: string };
        }
      ).record;
      if (!r || r.outcome !== 'approved') continue;
      walletOf.set(r.agentId, r.agentWallet);
      byWallet.set(r.agentWallet, {
        agentId: r.agentId,
        wallet: r.agentWallet,
        tier: r.tier,
        status: 'active',
        seq: e.seq,
      });
    } else if ((e.kind === 'freeze' || e.kind === 'offboard') && e.agentId) {
      const p = e.payload as FreezeRecord;
      if (p.tx && p.tx.outcome !== 'success') continue;
      const wallet = walletOf.get(e.agentId) ?? p.agentWallet;
      const l = byWallet.get(wallet);
      if (l)
        byWallet.set(wallet, {
          ...l,
          status: e.kind === 'freeze' ? 'frozen' : 'offboarded',
          seq: e.seq,
        });
    }
  }
  return byWallet;
}

export interface ChainReader {
  isAllowed(account: string): Promise<boolean>;
  isDenied(account: string): Promise<boolean>;
}

/**
 * Compares the expected listings with the chain for every candidate account. `governance` is
 * the issuer's account, allow-listed by the issuer's own first step and never by a decision.
 */
export async function compareWithChain(
  expected: Map<string, ExpectedListing>,
  candidates: Iterable<string>,
  chain: ChainReader,
  governance: string,
): Promise<{ findings: Finding[]; checked: number }> {
  const findings: Finding[] = [];
  const accounts = new Set([...candidates, ...expected.keys()]);
  for (const account of accounts) {
    const allowed = await chain.isAllowed(account);
    const denied = await chain.isDenied(account);
    const l = expected.get(account);
    const err = (message: string) => findings.push({ severity: 'error', account, message });
    if (account === governance) {
      if (!allowed) err('the issuer account is not on its own allow list');
      if (denied) err('the issuer account is on the deny list');
      continue;
    }
    if (!l) {
      if (allowed)
        err('allow-listed with no listing in the log (an approval with no decision entry?)');
      if (denied) err('on the deny list with no freeze entry in the log');
      continue;
    }
    const at = `agent ${l.agentId}, entry ${l.seq}`;
    if (l.status === 'active') {
      if (!allowed) err(`listed in the log (${at}) but not on the allow list`);
      if (denied) err(`listed in the log (${at}) but on the deny list with no freeze entry`);
    } else if (l.status === 'frozen') {
      if (!denied) err(`frozen in the log (${at}) but not on the deny list`);
    } else if (allowed) {
      err(`offboarded in the log (${at}) but still on the allow list`);
    }
  }
  return { findings, checked: accounts.size };
}
