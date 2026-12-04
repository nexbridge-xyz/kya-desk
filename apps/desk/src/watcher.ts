/**
 * The Desk's watcher. Two rounds:
 *
 * - Every 5 seconds (FAST_INTERVAL_MS), what a freeze depends on: each listed agent's registry
 *   status and whether its wallet is on the allow list and the deny list. A registry status other
 *   than active calls onRegistryInactive (the Desk freezes the wallet), then refreshes that
 *   agent's view.
 * - Every minute (SLOW_INTERVAL_MS): the badge, the agent card, each balance against its cap, and
 *   the desk-ops balance, which pays every anchor and sponsored x402 fee (about 6.1 to 6.2 CCD a
 *   payment on testnet, docs/VERIFIED.md section 6).
 *
 * Reads of public endpoints go through the Desk's limiter (2 requests a second), so with many
 * listed agents a round takes longer than its interval; a round never overlaps the previous one.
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
  /**
   * Called when the 5-second round finds a listed agent revoked or gone from the registry, with
   * the registry's record when there is one: the Desk freezes the wallet here. The agent's view
   * is refreshed right after it returns.
   */
  onRegistryInactive?: (
    agentId: string,
    status: AgentStatus | 'not found',
    agent?: RegistryAgent,
  ) => Promise<void>;
}

export const FAST_INTERVAL_MS = 5_000;
export const SLOW_INTERVAL_MS = 60_000;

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
  /** The later of the two times below. */
  checkedAt: string;
  /** Registry status and the two lists: every 5 seconds. */
  statusCheckedAt?: string;
  /** Badge, card, balance and cap: every minute. */
  detailsCheckedAt?: string;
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
  private timers: NodeJS.Timeout[] = [];
  constructor(private readonly d: WatcherDeps) {}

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

  private fastErrors = new Map<string, string[]>();
  private slowErrors = new Map<string, string[]>();
  private running = { fast: false, slow: false };

  /** The 5-second round: registry status and the two lists, for every listed agent. */
  async tickFast(): Promise<void> {
    await this.round('fast', async (r, a) => this.checkFast(r, a));
  }

  /** The 1-minute round: badge, card, balance against cap, and the desk-ops balance. */
  async tickSlow(): Promise<SponsorBudget | undefined> {
    await this.round('slow', async (r, a) => this.checkSlow(r, a));
    return this.checkSponsor();
  }

  /** Both rounds now: what a test or a first start needs. */
  async tick(): Promise<SponsorBudget | undefined> {
    await this.tickFast();
    return this.tickSlow();
  }

  /**
   * Re-reads one agent at once, both rounds. Called after a freeze or offboard, so the agent page
   * never shows the state from before it.
   */
  async refresh(agentId: string): Promise<AgentWatch | undefined> {
    const r = this.d.agents;
    const a = r?.listed().find((x) => x.agentId === agentId);
    if (!r || !a) {
      this.views.delete(agentId);
      return undefined;
    }
    this.wallets.set(a.agentId, a.wallet);
    await this.checkFast(r, a, { follow: false });
    await this.checkSlow(r, a);
    return this.views.get(agentId);
  }

  private async round(
    which: 'fast' | 'slow',
    check: (r: AgentReaders, a: WatchedAgent) => Promise<void>,
  ): Promise<void> {
    const r = this.d.agents;
    if (!r || this.running[which]) return;
    this.running[which] = true;
    try {
      const listed = r.listed();
      for (const id of this.views.keys()) {
        if (!listed.some((a) => a.agentId === id)) this.views.delete(id);
      }
      for (const a of listed) {
        this.wallets.set(a.agentId, a.wallet);
        await check(r, a);
      }
    } finally {
      this.running[which] = false;
    }
  }

  private reader(errors: string[]) {
    return async <T>(what: string, f: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await f();
      } catch (e) {
        errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
        return undefined;
      }
    };
  }

  private now(): string {
    return (this.d.now?.() ?? new Date()).toISOString();
  }

  /** Merges one round's fields into the agent's view; a field that round could not read is dropped. */
  private update(
    a: WatchedAgent,
    which: 'fast' | 'slow',
    fields: Partial<AgentWatch>,
    errors: string[],
  ): void {
    const at = this.now();
    const prev = this.views.get(a.agentId) ?? { agentId: a.agentId, checkedAt: at, cap: '' };
    const keys: Array<keyof AgentWatch> =
      which === 'fast'
        ? ['allowListed', 'denyListed', 'registryStatus']
        : ['badgeValid', 'balance', 'aboveCap', 'card'];
    const next: AgentWatch = { ...prev };
    for (const k of keys) delete next[k];
    (which === 'fast' ? this.fastErrors : this.slowErrors).set(a.agentId, errors);
    for (const e of errors) this.d.warn(`${a.label}: ${e}`);
    const allErrors = [
      ...(this.fastErrors.get(a.agentId) ?? []),
      ...(this.slowErrors.get(a.agentId) ?? []),
    ];
    delete next.errors;
    this.views.set(a.agentId, {
      ...next,
      ...fields,
      ...(which === 'fast' ? { statusCheckedAt: at } : { detailsCheckedAt: at }),
      checkedAt: at,
      ...(allErrors.length ? { errors: allErrors } : {}),
    });
  }

  private async checkFast(
    r: AgentReaders,
    a: WatchedAgent,
    o: { follow?: boolean } = {},
  ): Promise<void> {
    const errors: string[] = [];
    const read = this.reader(errors);
    const reg = await read('registry', () => r.registry(a.agentId));
    const registryFailed = errors.length > 0;
    const allowListed = await read('allow list', () => r.isAllowed(a.wallet));
    const denyListed = await read('deny list', () => r.isDenied(a.wallet));
    const registryStatus = registryFailed ? undefined : reg ? reg.status : ('not found' as const);
    if (reg) this.registry.set(a.agentId, reg);
    this.update(
      a,
      'fast',
      {
        ...(allowListed !== undefined ? { allowListed } : {}),
        ...(denyListed !== undefined ? { denyListed } : {}),
        ...(registryStatus !== undefined ? { registryStatus } : {}),
      },
      errors,
    );
    if (
      o.follow !== false &&
      registryStatus !== undefined &&
      registryStatus !== 'active' &&
      this.d.onRegistryInactive
    ) {
      try {
        await this.d.onRegistryInactive(a.agentId, registryStatus, reg ?? undefined);
      } catch (e) {
        this.d.warn(
          `${a.label}: acting on registry status ${registryStatus} failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.refresh(a.agentId);
    }
  }

  private registry = new Map<string, RegistryAgent>();

  private async checkSlow(r: AgentReaders, a: WatchedAgent): Promise<void> {
    const errors: string[] = [];
    const read = this.reader(errors);
    const badgeValid = await read('badge', () => r.badgeValid(a.agentId));
    const balance = await read('balance', () => r.balanceOf(a.wallet));
    const aboveCap = a.checkCap && balance !== undefined ? balance > a.cap : undefined;
    if (aboveCap) {
      this.d.warn(
        `ALERT ${a.label} (${a.wallet}) holds ${r.format(balance!)}, above its cap of ${r.format(a.cap)}: the cap bounds what the Desk loads, and others have paid this wallet`,
      );
    }
    // The card's URI and hash come from the registry read of the 5-second round.
    const reg = this.registry.get(a.agentId);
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
    this.update(
      a,
      'slow',
      {
        cap: r.format(a.cap),
        ...(badgeValid !== undefined ? { badgeValid } : {}),
        ...(balance !== undefined ? { balance: r.format(balance) } : {}),
        ...(aboveCap !== undefined ? { aboveCap } : {}),
        ...(card ? { card } : {}),
      },
      errors,
    );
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

  /** Starts both rounds: registry status and lists every 5 s, the rest every minute. */
  start(fastMs = FAST_INTERVAL_MS, slowMs = SLOW_INTERVAL_MS): void {
    void this.tick();
    this.timers = [
      setInterval(() => void this.tickFast(), fastMs),
      setInterval(() => void this.tickSlow(), slowMs),
    ];
    for (const t of this.timers) t.unref();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}
