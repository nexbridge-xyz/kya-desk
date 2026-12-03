/**
 * The Desk's watcher. Today it checks one thing: the desk-ops balance, which pays every anchor
 * and every sponsored x402 fee (about 6.17 CCD a payment on testnet, docs/VERIFIED.md section 6).
 * Below the threshold it warns, so sponsorship never stops by surprise. Phase 3 adds the
 * per-agent checks (registry status, badge, mandate expiry) and the freeze.
 */
import type { AgentCardInfo, AgentStatus, RegistryAgent } from '@kya-desk/kya-core';

export interface SponsorBudget {
  account: string;
  /** In CCD, six decimals. */
  balance: string;
  minimum: string;
  low: boolean;
  checkedAt: string;
}

export interface WatcherDeps {
  account: string;
  /** Reads the account's CCD balance in microCCD. */
  balanceOf: (account: string) => Promise<bigint>;
  /** Warn below this many microCCD. */
  minimumMicroCcd: bigint;
  warn: (message: string) => void;
  now?: () => Date;
  /**
   * Listed agents and how to read their state. The caps bound what the Desk loads; other listed
   * wallets can still pay an agent wallet, so a balance above its cap is possible and is reported.
   */
  agents?: AgentReaders;
}

export interface WatchedAgent {
  agentId: string;
  wallet: string;
  /** Smallest token unit. */
  cap: bigint;
  label: string;
  /** False for receive-only sellers (cap 0), whose purpose is to be paid. */
  checkCap: boolean;
}

export interface AgentReaders {
  listed: () => WatchedAgent[];
  balanceOf: (wallet: string) => Promise<bigint>;
  format: (amount: bigint) => string;
  isAllowed: (wallet: string) => Promise<boolean>;
  isDenied: (wallet: string) => Promise<boolean>;
  registry: (agentId: string) => Promise<RegistryAgent | undefined>;
  badgeValid: (agentId: string) => Promise<boolean>;
  /** Reads the card; called again only when the card's URI or pinned hash changes. */
  card?: (agentUri: string, metadataHash: string | undefined) => Promise<AgentCardInfo>;
}

/** The watcher's view of one listed agent at its last check. Fields it could not read are absent. */
export interface AgentWatch {
  agentId: string;
  checkedAt: string;
  allowListed?: boolean;
  denyListed?: boolean;
  /** The CIS-8004 status, or 'not found'. */
  registryStatus?: AgentStatus | 'not found';
  badgeValid?: boolean;
  balance?: string;
  cap: string;
  /** Balance above the cap. Not checked (absent) for receive-only sellers. */
  aboveCap?: boolean;
  card?: AgentCardInfo;
  /** Reads that failed in this check. */
  errors?: string[];
}

export interface OverCap {
  agentId: string;
  wallet: string;
  balance: string;
  cap: string;
}

const ccd = (micro: bigint): string =>
  `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;

export class Watcher {
  private last: SponsorBudget | undefined;
  private views = new Map<string, AgentWatch>();
  private cards = new Map<string, { key: string; info: AgentCardInfo }>();
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly d: WatcherDeps) {}

  /** One round of checks. A failed read is reported and does not stop the watcher. */
  async tick(): Promise<SponsorBudget | undefined> {
    await this.checkAgents();
    return this.checkSponsor();
  }

  /** Listed wallets whose balance was above their cap at the last check. */
  aboveCap(): OverCap[] {
    return [...this.views.values()]
      .filter((v) => v.aboveCap === true)
      .map((v) => ({
        agentId: v.agentId,
        wallet: this.wallets.get(v.agentId) ?? '',
        balance: v.balance ?? '',
        cap: v.cap,
      }));
  }

  /** The watcher's view of one agent at its last check, if it has checked it. */
  agentView(agentId: string): AgentWatch | undefined {
    return this.views.get(agentId);
  }

  private wallets = new Map<string, string>();

  private async checkAgents(): Promise<void> {
    const r = this.d.agents;
    if (!r) return;
    const listed = r.listed();
    for (const id of this.views.keys()) {
      if (!listed.some((a) => a.agentId === id)) this.views.delete(id);
    }
    for (const a of listed) {
      this.wallets.set(a.agentId, a.wallet);
      this.views.set(a.agentId, await this.checkAgent(r, a));
    }
  }

  private async checkAgent(r: AgentReaders, a: WatchedAgent): Promise<AgentWatch> {
    const errors: string[] = [];
    const read = async <T>(what: string, f: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await f();
      } catch (e) {
        errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
        return undefined;
      }
    };
    const allowListed = await read('allow list', () => r.isAllowed(a.wallet));
    const denyListed = await read('deny list', () => r.isDenied(a.wallet));
    const reg = await read('registry', () => r.registry(a.agentId));
    const registryFailed = errors.some((e) => e.startsWith('registry'));
    const badgeValid = await read('badge', () => r.badgeValid(a.agentId));
    const balance = await read('balance', () => r.balanceOf(a.wallet));
    const aboveCap = a.checkCap && balance !== undefined ? balance > a.cap : undefined;
    if (aboveCap) {
      this.d.warn(
        `ALERT ${a.label} (${a.wallet}) holds ${r.format(balance!)}, above its cap of ${r.format(a.cap)}: the cap bounds what the Desk loads, and others have paid this wallet`,
      );
    }
    let card: AgentCardInfo | undefined;
    if (r.card && reg?.agentUri) {
      const key = `${reg.agentUri}#${reg.metadataHash ?? ''}`;
      const hit = this.cards.get(a.agentId);
      if (hit?.key === key) card = hit.info;
      else {
        card = await read('card', () => r.card!(reg.agentUri!, reg.metadataHash));
        if (card) this.cards.set(a.agentId, { key, info: card });
      }
    }
    for (const e of errors) this.d.warn(`${a.label}: ${e}`);
    return {
      agentId: a.agentId,
      checkedAt: (this.d.now?.() ?? new Date()).toISOString(),
      ...(allowListed !== undefined ? { allowListed } : {}),
      ...(denyListed !== undefined ? { denyListed } : {}),
      ...(!registryFailed ? { registryStatus: reg ? reg.status : ('not found' as const) } : {}),
      ...(badgeValid !== undefined ? { badgeValid } : {}),
      ...(balance !== undefined ? { balance: r.format(balance) } : {}),
      cap: r.format(a.cap),
      ...(aboveCap !== undefined ? { aboveCap } : {}),
      ...(card ? { card } : {}),
      ...(errors.length ? { errors } : {}),
    };
  }

  private async checkSponsor(): Promise<SponsorBudget | undefined> {
    try {
      const micro = await this.d.balanceOf(this.d.account);
      const low = micro < this.d.minimumMicroCcd;
      this.last = {
        account: this.d.account,
        balance: ccd(micro),
        minimum: ccd(this.d.minimumMicroCcd),
        low,
        checkedAt: (this.d.now?.() ?? new Date()).toISOString(),
      };
      if (low) {
        this.d.warn(
          `desk-ops balance ${this.last.balance} CCD is below ${this.last.minimum} CCD: top it up before sponsorship stops`,
        );
      }
      return this.last;
    } catch (e) {
      this.d.warn(
        `desk-ops balance could not be read: ${e instanceof Error ? e.message : String(e)}`,
      );
      return undefined;
    }
  }

  sponsorBudget(): SponsorBudget | undefined {
    return this.last;
  }

  start(intervalMs: number): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
