/**
 * The Desk's watcher. Today it checks one thing: the desk-ops balance, which pays every anchor
 * and every sponsored x402 fee (about 6.17 CCD a payment on testnet, docs/VERIFIED.md section 6).
 * Below the threshold it warns, so sponsorship never stops by surprise. Phase 3 adds the
 * per-agent checks (registry status, badge, mandate expiry) and the freeze.
 */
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
}

const ccd = (micro: bigint): string =>
  `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;

export class Watcher {
  private last: SponsorBudget | undefined;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly d: WatcherDeps) {}

  /** One round of checks. A failed read is reported and does not stop the watcher. */
  async tick(): Promise<SponsorBudget | undefined> {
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
