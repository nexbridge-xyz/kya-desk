/**
 * "Check an agent" (snapshot mode only): the Desk's Tier 1 checks that need no keys, run in the
 * browser against public Concordium testnet endpoints. Read-only: it is not an application, it
 * sends nothing to the Desk and writes nothing to the evidence log.
 *
 * This file holds the parts that need no SDK: the checker's shape, the agent id from the input,
 * the request spacing and the per-agent cache. The checker itself (the registry over gRPC-web and
 * the badge service, through kya-core's browser entry) loads only when someone runs a check.
 */
import type { Check } from './api.js';

/** One run of the checks for one agent. */
export interface AgentCheckRun {
  agentId: string;
  checks: Check[];
  /** The checks stopped at the first failure; later ones were not run. */
  stopped: boolean;
  checkedAt: string;
  /**
   * The agent wallet on the token contract's allow and deny lists: on-chain state, read whenever
   * the registry gives a wallet, also after a stop. Not one of the counted checks.
   */
  lists?: WalletLists;
}

export type WalletLists =
  | { wallet: string; contract: string; allowed: boolean; denied: boolean }
  | { wallet: string; contract?: string; error: string };

export interface Checker {
  check(agentId: string): Promise<AgentCheckRun>;
}

/** What an application needs beyond these checks. */
export const NOT_CHECKED: ReadonlyArray<{ id: string; why: string }> = [
  {
    id: 'wallet.challenge',
    why: 'the agent wallet signs a one-time Desk challenge when it applies',
  },
  { id: 'selfServe.dailyCap', why: "the Desk's limit on new agents a day" },
];

/** The 16-hex registry token id for "1697", "#1697" or a token id; undefined if neither. */
export function agentIdFromInput(input: string): string | undefined {
  const v = input.trim();
  if (/^[0-9a-f]{16}$/.test(v)) return v;
  const m = /^#?(\d{1,19})$/.exec(v);
  if (!m) return undefined;
  const n = BigInt(m[1]!);
  if (n >= 1n << 64n) return undefined;
  // u64, little-endian, as the registry's schema renders token ids.
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, n, true);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** "4 of 5 checks pass": what passed, never whether the Desk would approve. */
export function runSummary(run: AgentCheckRun): string {
  const passed = run.checks.filter((c) => c.passed).length;
  return `${passed} of ${run.checks.length} checks that need no keys pass`;
}

/**
 * A fetch that starts at most one request every `gapMs` (500 ms: two a second), to be gentle
 * with public endpoints. Requests wait their turn; none are dropped.
 */
export function spacedFetch(
  inner: typeof fetch,
  gapMs = 500,
  now: () => number = () => Date.now(),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): typeof fetch {
  let next = 0;
  return async (input, init) => {
    const at = Math.max(now(), next);
    next = at + gapMs;
    const wait = at - now();
    if (wait > 0) await sleep(wait);
    return inner(input, init);
  };
}

/**
 * One check at a time, and the same agent at most once a minute: a repeat within 60 s shows the
 * earlier result.
 */
export class CheckQueue {
  private readonly cache = new Map<string, AgentCheckRun>();
  private busy = false;

  constructor(
    private readonly checker: Checker,
    private readonly ttlMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get running(): boolean {
    return this.busy;
  }

  async check(agentId: string): Promise<{ run: AgentCheckRun; cached: boolean }> {
    const hit = this.cache.get(agentId);
    if (hit && this.now() - Date.parse(hit.checkedAt) < this.ttlMs)
      return { run: hit, cached: true };
    if (this.busy) throw new Error('A check is already running.');
    this.busy = true;
    try {
      const run = await this.checker.check(agentId);
      this.cache.set(agentId, run);
      return { run, cached: false };
    } finally {
      this.busy = false;
    }
  }
}
